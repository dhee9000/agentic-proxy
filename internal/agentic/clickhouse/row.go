package clickhouse

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/usage"
)

// Row is one archived request. JSON tags match the table columns.
type Row struct {
	TS               string `json:"ts"`
	RequestID        string `json:"request_id"`
	Method           string `json:"method"`
	Path             string `json:"path"`
	Client           string `json:"client"`
	ClientIP         string `json:"client_ip"`
	UserAgent        string `json:"user_agent"`
	APIKeyHash       string `json:"api_key_hash"`
	SessionID        string `json:"session_id"`
	ParentSessionID  string `json:"parent_session_id"`
	Provider         string `json:"provider"`
	Model            string `json:"model"`
	Alias            string `json:"alias"`
	ResponseModel    string `json:"response_model"`
	AuthID           string `json:"auth_id"`
	AuthIndex        string `json:"auth_index"`
	AuthEmail        string `json:"auth_email"`
	Transport        string `json:"transport"`
	Status           int    `json:"status"`
	UpstreamStatus   int    `json:"upstream_status"`
	Failed           int    `json:"failed"`
	FailureCode      string `json:"failure_code"`
	Error            string `json:"error"`
	LatencyMS        int64  `json:"latency_ms"`
	TTFTMS           int64  `json:"ttft_ms"`
	InputTokens      int64  `json:"input_tokens"`
	OutputTokens     int64  `json:"output_tokens"`
	ReasoningTokens  int64  `json:"reasoning_tokens"`
	CacheReadTokens  int64  `json:"cache_read_tokens"`
	CacheWriteTokens int64  `json:"cache_write_tokens"`
	TotalTokens      int64  `json:"total_tokens"`
	RequestHeaders   string `json:"request_headers"`
	RequestBody      string `json:"request_body"`
	ResponseHeaders  string `json:"response_headers"`
	ResponseBody     string `json:"response_body"`
	UpstreamRequest  string `json:"upstream_request"`
	UpstreamResponse string `json:"upstream_response"`
	QuotaSignals     string `json:"quota_signals"`
	UsageJoined      int    `json:"usage_joined"`

	requestedAt time.Time
}

const tsLayout = "2006-01-02 15:04:05.000"

func formatTS(t time.Time) string {
	if t.IsZero() {
		t = time.Now()
	}
	return t.UTC().Format(tsLayout)
}

var redactedHeaders = map[string]bool{
	"authorization": true, "proxy-authorization": true, "cookie": true, "set-cookie": true,
	"x-api-key": true, "x-goog-api-key": true, "x-management-key": true, "anthropic-auth-token": true,
}

// headersJSON serialises headers with secrets removed.
func headersJSON(headers map[string][]string) string {
	if len(headers) == 0 {
		return "{}"
	}
	clean := make(map[string]string, len(headers))
	for key, values := range headers {
		if redactedHeaders[strings.ToLower(key)] {
			clean[key] = "[redacted]"
			continue
		}
		clean[key] = strings.Join(values, ", ")
	}
	encoded, errMarshal := json.Marshal(clean)
	if errMarshal != nil {
		return "{}"
	}
	return string(encoded)
}

// quotaSignalsJSON keeps only rate-limit headers from an upstream response.
func quotaSignalsJSON(headers http.Header) string {
	if len(headers) == 0 {
		return ""
	}
	signals := map[string]string{}
	for key, values := range headers {
		lower := strings.ToLower(key)
		if strings.HasPrefix(lower, "anthropic-ratelimit-") || strings.HasPrefix(lower, "x-codex-") || lower == "retry-after" {
			if len(values) > 0 {
				signals[key] = values[len(values)-1]
			}
		}
	}
	if len(signals) == 0 {
		return ""
	}
	encoded, errMarshal := json.Marshal(signals)
	if errMarshal != nil {
		return ""
	}
	return string(encoded)
}

// classifyClient maps a User-Agent to a short client label.
func classifyClient(userAgent string) string {
	ua := strings.ToLower(userAgent)
	switch {
	case strings.Contains(ua, "claude-cli") || strings.Contains(ua, "claude-code"):
		return "claude-code"
	case strings.Contains(ua, "codex"):
		return "codex"
	case strings.Contains(ua, "t3code") || strings.Contains(ua, "t3-code"):
		return "t3code"
	case ua == "":
		return "unknown"
	default:
		return "other"
	}
}

func firstHeader(headers map[string][]string, names ...string) string {
	for _, name := range names {
		for key, values := range headers {
			if strings.EqualFold(key, name) && len(values) > 0 && strings.TrimSpace(values[0]) != "" {
				return strings.TrimSpace(values[0])
			}
		}
	}
	return ""
}

func hashAPIKey(key string) string {
	key = strings.TrimSpace(key)
	if key == "" {
		return ""
	}
	sum := sha256.Sum256([]byte(key))
	return hex.EncodeToString(sum[:8])
}

func truncateBody(body []byte, limit int) string {
	if limit > 0 && len(body) > limit {
		return string(body[:limit]) + "\n...[truncated " + itoa(len(body)-limit) + " bytes]"
	}
	return string(body)
}

func itoa(n int) string { return strconv.Itoa(n) }

// applyUsage merges a usage record into the row.
func (r *Row) applyUsage(record usage.Record, resolveEmail func(string) string) {
	r.Provider = record.Provider
	r.Model = record.Model
	r.Alias = record.Alias
	r.ResponseModel = record.ResponseModel
	r.AuthID = record.AuthID
	r.AuthIndex = record.AuthIndex
	if resolveEmail != nil && record.AuthID != "" {
		r.AuthEmail = resolveEmail(record.AuthID)
	}
	if record.SessionID != "" {
		r.SessionID = record.SessionID
	}
	r.ParentSessionID = record.ParentSessionID
	if r.APIKeyHash == "" {
		r.APIKeyHash = hashAPIKey(record.APIKey)
	}
	if record.Failed {
		r.Failed = 1
		r.FailureCode = record.Fail.Code
		if r.UpstreamStatus == 0 {
			r.UpstreamStatus = record.Fail.StatusCode
		}
		if r.Error == "" {
			r.Error = truncateBody([]byte(record.Fail.Body), 2048)
		}
	}
	if r.LatencyMS == 0 && record.Latency > 0 {
		r.LatencyMS = record.Latency.Milliseconds()
	}
	if r.TTFTMS == 0 && record.TTFT > 0 {
		r.TTFTMS = record.TTFT.Milliseconds()
	}
	r.InputTokens = record.Detail.InputTokens
	r.OutputTokens = record.Detail.OutputTokens
	r.ReasoningTokens = record.Detail.ReasoningTokens
	r.CacheReadTokens = record.Detail.CacheReadTokens + record.Detail.CachedTokens
	r.CacheWriteTokens = record.Detail.CacheCreationTokens
	r.TotalTokens = record.Detail.TotalTokens
	if r.TotalTokens == 0 {
		r.TotalTokens = r.InputTokens + r.OutputTokens + r.CacheReadTokens + r.CacheWriteTokens
	}
	if r.QuotaSignals == "" {
		r.QuotaSignals = quotaSignalsJSON(record.ResponseHeaders)
	}
	if r.Transport == "" && record.Stream {
		r.Transport = "stream"
	}
	r.UsageJoined = 1
}
