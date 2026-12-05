package quota

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
)

// Upstream usage endpoints. These are the same calls the Management Center panel
// and T3 Code make through /v0/management/api-call.
const (
	claudeUsageURL   = "https://api.anthropic.com/api/oauth/usage"
	codexUsageURL    = "https://chatgpt.com/backend-api/wham/usage"
	codexCreditsURL  = "https://chatgpt.com/backend-api/wham/rate-limit-reset-credits"
	claudeBetaHeader = "oauth-2025-04-20"
	claudeUserAgent  = "claude-code/2.1.273"
	maxUsageBody     = 1 << 20
)

// UsageFetcher calls provider usage endpoints with a credential's bearer token.
type UsageFetcher struct {
	Client *http.Client
}

// FetchResult is what one poll produced.
type FetchResult struct {
	Windows []Window
	Plan    string
	Credits *Credits
}

type claudeUsagePayload struct {
	FiveHour *claudeUsageWindow `json:"five_hour"`
	SevenDay *claudeUsageWindow `json:"seven_day"`
	Limits   []struct {
		Kind     string   `json:"kind"`
		Percent  *float64 `json:"percent"`
		ResetsAt *string  `json:"resets_at"`
		Scope    *struct {
			Model *struct {
				DisplayName string `json:"display_name"`
			} `json:"model"`
		} `json:"scope"`
	} `json:"limits"`
}

type claudeUsageWindow struct {
	Utilization *float64 `json:"utilization"`
	ResetsAt    *string  `json:"resets_at"`
}

type codexUsagePayload struct {
	PlanType  string `json:"plan_type"`
	RateLimit *struct {
		Primary   *codexUsageWindow `json:"primary_window"`
		Secondary *codexUsageWindow `json:"secondary_window"`
	} `json:"rate_limit"`
	Credits *struct {
		Balance    any  `json:"balance"`
		HasCredits bool `json:"has_credits"`
	} `json:"credits"`
}

type codexUsageWindow struct {
	UsedPercent        float64 `json:"used_percent"`
	ResetAt            *int64  `json:"reset_at"`
	LimitWindowSeconds *int64  `json:"limit_window_seconds"`
	ResetAfterSeconds  *int64  `json:"reset_after_seconds"`
}

type codexCreditsPayload struct {
	Credits []struct {
		ID        string `json:"id"`
		Status    string `json:"status"`
		ResetType string `json:"reset_type"`
		ExpiresAt string `json:"expires_at"`
	} `json:"credits"`
}

// FetchClaude polls the Claude OAuth usage endpoint.
func (f *UsageFetcher) FetchClaude(ctx context.Context, token string, now time.Time) (FetchResult, error) {
	headers := http.Header{
		"Authorization":  {"Bearer " + token},
		"Anthropic-Beta": {claudeBetaHeader},
		"User-Agent":     {claudeUserAgent},
		"Accept":         {"application/json"},
	}
	body, status, errGet := f.get(ctx, claudeUsageURL, headers)
	if errGet != nil {
		return FetchResult{}, errGet
	}
	if status != http.StatusOK {
		return FetchResult{}, &UpstreamError{Status: status, Body: truncate(body)}
	}
	var payload claudeUsagePayload
	if errDecode := json.Unmarshal(body, &payload); errDecode != nil {
		return FetchResult{}, fmt.Errorf("decode claude usage: %w", errDecode)
	}
	return FetchResult{Windows: ParseClaudeUsage(payload, now), Plan: "Claude Subscription"}, nil
}

// ParseClaudeUsage converts the /api/oauth/usage payload into windows.
func ParseClaudeUsage(payload claudeUsagePayload, now time.Time) []Window {
	var windows []Window
	add := func(id string, kind Kind, seconds int64, label, model string, pct *float64, resetsAt *string) {
		if pct == nil {
			return
		}
		w := Window{ID: id, Kind: kind, Label: label, WindowSeconds: seconds, UsedPercent: clampPercent(*pct), ObservedAt: now, Source: SourcePoll, Model: model}
		if resetsAt != nil {
			if t, errParse := time.Parse(time.RFC3339, strings.TrimSpace(*resetsAt)); errParse == nil {
				w.ResetsAt = t.UTC()
			}
		}
		windows = append(windows, w)
	}
	if payload.FiveHour != nil {
		add(WindowClaudeFiveHour, KindSession, fiveHours, "5-hour", "", payload.FiveHour.Utilization, payload.FiveHour.ResetsAt)
	}
	if payload.SevenDay != nil {
		add(WindowClaudeSevenDay, KindWeekly, sevenDays, "7-day", "", payload.SevenDay.Utilization, payload.SevenDay.ResetsAt)
	}
	for _, limit := range payload.Limits {
		if limit.Kind != "weekly_scoped" || limit.Scope == nil || limit.Scope.Model == nil {
			continue
		}
		name := strings.TrimSpace(limit.Scope.Model.DisplayName)
		if name == "" {
			continue
		}
		slug := modelSlug(name)
		add(WindowClaudeSevenDay+"_"+slug, KindWeekly, sevenDays, "7-day "+name, slug, limit.Percent, limit.ResetsAt)
	}
	sortWindows(windows)
	return windows
}

// FetchCodex polls the Codex usage endpoint and, best effort, the reset-credits list.
func (f *UsageFetcher) FetchCodex(ctx context.Context, token, accountID string, now time.Time) (FetchResult, error) {
	headers := http.Header{
		"Authorization": {"Bearer " + token},
		"Content-Type":  {"application/json"},
		"OpenAI-Beta":   {"codex-1"},
		"Originator":    {"Codex Desktop"},
		"Accept":        {"application/json"},
	}
	if accountID != "" {
		headers.Set("Chatgpt-Account-Id", accountID)
	}
	body, status, errGet := f.get(ctx, codexUsageURL, headers)
	if errGet != nil {
		return FetchResult{}, errGet
	}
	if status != http.StatusOK {
		return FetchResult{}, &UpstreamError{Status: status, Body: truncate(body)}
	}
	var payload codexUsagePayload
	if errDecode := json.Unmarshal(body, &payload); errDecode != nil {
		return FetchResult{}, fmt.Errorf("decode codex usage: %w", errDecode)
	}
	result := FetchResult{Windows: ParseCodexUsage(payload, now), Plan: strings.TrimSpace(payload.PlanType)}
	if payload.Credits != nil && payload.Credits.Balance != nil {
		result.Credits = &Credits{Balance: fmt.Sprint(payload.Credits.Balance)}
	}
	if creditsBody, creditsStatus, errCredits := f.get(ctx, codexCreditsURL, headers); errCredits == nil && creditsStatus == http.StatusOK {
		var credits codexCreditsPayload
		if json.Unmarshal(creditsBody, &credits) == nil {
			if result.Credits == nil {
				result.Credits = &Credits{}
			}
			for _, c := range credits.Credits {
				if c.ResetType != "codex_rate_limits" || c.Status != "available" {
					continue
				}
				expires, errParse := time.Parse(time.RFC3339, c.ExpiresAt)
				if errParse != nil || !expires.After(now) {
					continue
				}
				result.Credits.Available++
				if result.Credits.NextExpiresAt.IsZero() || expires.Before(result.Credits.NextExpiresAt) {
					result.Credits.NextExpiresAt = expires.UTC()
					result.Credits.NextCreditID = c.ID
				}
			}
		}
	}
	return result, nil
}

// ParseCodexUsage converts the /wham/usage payload into windows.
func ParseCodexUsage(payload codexUsagePayload, now time.Time) []Window {
	if payload.RateLimit == nil {
		return nil
	}
	var windows []Window
	add := func(id string, raw *codexUsageWindow) {
		if raw == nil {
			return
		}
		w := Window{ID: id, UsedPercent: clampPercent(raw.UsedPercent), ObservedAt: now, Source: SourcePoll}
		if raw.LimitWindowSeconds != nil && *raw.LimitWindowSeconds > 0 {
			w.WindowSeconds = *raw.LimitWindowSeconds
		}
		if raw.ResetAt != nil && *raw.ResetAt > 0 {
			w.ResetsAt = time.Unix(*raw.ResetAt, 0).UTC()
		} else if raw.ResetAfterSeconds != nil && *raw.ResetAfterSeconds > 0 {
			w.ResetsAt = now.Add(time.Duration(*raw.ResetAfterSeconds) * time.Second).UTC()
		}
		if w.WindowSeconds == 0 && id == WindowCodexPrimary && (payload.PlanType == "free" || payload.PlanType == "go") {
			w.WindowSeconds = thirtyDays
		}
		finishCodexWindow(&w, id)
		windows = append(windows, w)
	}
	add(WindowCodexPrimary, payload.RateLimit.Primary)
	add(WindowCodexSecondary, payload.RateLimit.Secondary)
	return windows
}

// UpstreamError reports a non-200 usage response.
type UpstreamError struct {
	Status int
	Body   string
}

func (e *UpstreamError) Error() string {
	return fmt.Sprintf("upstream usage endpoint returned HTTP %d: %s", e.Status, e.Body)
}

func (f *UsageFetcher) get(ctx context.Context, rawURL string, headers http.Header) ([]byte, int, error) {
	req, errNew := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if errNew != nil {
		return nil, 0, errNew
	}
	for k, vs := range headers {
		for _, v := range vs {
			req.Header.Add(k, v)
		}
	}
	client := f.Client
	if client == nil {
		client = http.DefaultClient
	}
	resp, errDo := client.Do(req)
	if errDo != nil {
		return nil, 0, errDo
	}
	defer func() {
		if errClose := resp.Body.Close(); errClose != nil {
			_ = errClose
		}
	}()
	body, errRead := io.ReadAll(io.LimitReader(resp.Body, maxUsageBody))
	if errRead != nil {
		return nil, resp.StatusCode, errRead
	}
	return body, resp.StatusCode, nil
}

func truncate(b []byte) string {
	const limit = 200
	s := strings.TrimSpace(string(b))
	if len(s) > limit {
		return s[:limit] + "..."
	}
	return s
}

// modelSlug turns "Claude Opus 4" into "opus" style identifiers that match the
// family names Anthropic uses in anthropic-ratelimit-unified-7d_<family> headers.
func modelSlug(displayName string) string {
	lower := strings.ToLower(strings.TrimSpace(displayName))
	for _, family := range []string{"fable", "opus", "sonnet", "haiku", "mythos"} {
		if strings.Contains(lower, family) {
			return family
		}
	}
	var b strings.Builder
	for _, r := range lower {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
		case r == ' ' || r == '-' || r == '_':
			b.WriteRune('_')
		}
	}
	return strings.Trim(b.String(), "_")
}
