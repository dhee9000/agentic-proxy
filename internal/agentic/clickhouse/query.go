package clickhouse

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/MoeForge/moego/json"
)

// Query is an allowlisted, parameterised SELECT. User input never reaches the
// SQL text: every filter value is bound through ClickHouse query parameters
// ({name:Type} placeholders sent as param_<name> form fields).
type Query struct {
	SQL    string
	Params map[string]string
}

// QueryInput is the decoded request for a named query.
type QueryInput struct {
	Name     string
	From     time.Time
	To       time.Time
	Model    string
	Provider string
	Auth     string // auth_id or auth_email
	Key      string // api_key_hash
	Client   string
	Status   string // 2xx | 4xx | 5xx | failed | ok
	Session  string
	ID       string // request_id (query "request")
	Limit    int
	CursorTS string
	CursorID string
	By       string // insights_breakdown / costs_breakdown dimension; costs_series group (also read from `group`)
	Database string // archive_stats: the sink database, bound for system.parts
}

const (
	maxQueryLimit     = 200
	defaultQueryLimit = 50
	defaultPeriod     = 24 * time.Hour
	breakdownLimit    = 50
	failuresLimit     = 100
)

// listColumns are the columns returned by the requests list (no bodies).
var listColumns = []string{
	"ts", "request_id", "method", "path", "client", "api_key_hash", "session_id",
	"provider", "model", "alias", "response_model", "auth_id", "auth_index", "auth_email",
	"transport", "status", "upstream_status", "failed", "failure_code",
	"latency_ms", "ttft_ms", "input_tokens", "output_tokens", "reasoning_tokens",
	"cache_read_tokens", "cache_write_tokens", "total_tokens", "usage_joined",
}

// detailColumns adds bodies and headers for a single request.
var detailColumns = append(append([]string{}, listColumns...),
	"client_ip", "user_agent", "parent_session_id", "error",
	"request_headers", "request_body", "response_headers", "response_body",
	"upstream_request", "upstream_response", "quota_signals")

// breakdownColumns maps the `by` dimension to a column expression.
var breakdownColumns = map[string]string{
	"model":    "model",
	"provider": "provider",
	"client":   "client",
	"key":      "api_key_hash",
	"status":   "toString(status)",
}

// ParseQueryInput reads the query string of a named query request. `period`
// (1h, 24h, 7d) is a shorthand for from=now-period; explicit RFC3339 from/to win.
func ParseQueryInput(name string, values url.Values, now time.Time) (QueryInput, error) {
	in := QueryInput{
		Name:     name,
		Model:    strings.TrimSpace(values.Get("model")),
		Provider: strings.TrimSpace(values.Get("provider")),
		Auth:     strings.TrimSpace(values.Get("auth")),
		Key:      strings.TrimSpace(values.Get("key")),
		Client:   strings.TrimSpace(values.Get("client")),
		Status:   strings.ToLower(strings.TrimSpace(values.Get("status"))),
		Session:  strings.TrimSpace(values.Get("session")),
		ID:       strings.TrimSpace(values.Get("id")),
		By:       strings.ToLower(strings.TrimSpace(values.Get("by"))),
		Limit:    defaultQueryLimit,
	}
	if in.By == "" {
		in.By = strings.ToLower(strings.TrimSpace(values.Get("group")))
	}
	if raw := strings.TrimSpace(values.Get("limit")); raw != "" {
		n, errAtoi := strconv.Atoi(raw)
		if errAtoi != nil || n <= 0 {
			return in, fmt.Errorf("invalid limit %q", raw)
		}
		in.Limit = n
	}
	if in.Limit > maxQueryLimit {
		in.Limit = maxQueryLimit
	}
	if cursor := strings.TrimSpace(values.Get("cursor")); cursor != "" {
		ts, id, ok := strings.Cut(cursor, "|")
		if !ok || ts == "" || id == "" {
			return in, fmt.Errorf("invalid cursor")
		}
		parsed, errCursor := parseInstant(ts)
		if errCursor != nil {
			return in, fmt.Errorf("invalid cursor: %w", errCursor)
		}
		in.CursorTS = formatTS(parsed)
		in.CursorID = id
	}
	switch in.Status {
	case "", "2xx", "4xx", "5xx", "failed", "ok":
	default:
		return in, fmt.Errorf("invalid status %q", in.Status)
	}
	in.To = now
	if raw := strings.TrimSpace(values.Get("to")); raw != "" {
		parsed, errTo := parseInstant(raw)
		if errTo != nil {
			return in, fmt.Errorf("invalid to: %w", errTo)
		}
		in.To = parsed
	}
	period := defaultPeriod
	if raw := strings.TrimSpace(values.Get("period")); raw != "" {
		d, errPeriod := parsePeriod(raw)
		if errPeriod != nil {
			return in, errPeriod
		}
		period = d
	}
	in.From = in.To.Add(-period)
	if raw := strings.TrimSpace(values.Get("from")); raw != "" {
		parsed, errFrom := parseInstant(raw)
		if errFrom != nil {
			return in, fmt.Errorf("invalid from: %w", errFrom)
		}
		in.From = parsed
	}
	if !in.From.Before(in.To) {
		return in, fmt.Errorf("from must be before to")
	}
	return in, nil
}

func parseInstant(raw string) (time.Time, error) {
	for _, layout := range []string{time.RFC3339Nano, time.RFC3339, tsLayout, "2006-01-02 15:04:05", "2006-01-02"} {
		if t, errParse := time.Parse(layout, raw); errParse == nil {
			return t.UTC(), nil
		}
	}
	if ms, errAtoi := strconv.ParseInt(raw, 10, 64); errAtoi == nil && ms > 1e11 {
		return time.UnixMilli(ms).UTC(), nil
	}
	return time.Time{}, fmt.Errorf("unrecognised time %q", raw)
}

// parsePeriod accepts Go durations plus a `d` suffix for days.
func parsePeriod(raw string) (time.Duration, error) {
	if strings.HasSuffix(raw, "d") {
		days, errAtoi := strconv.Atoi(strings.TrimSuffix(raw, "d"))
		if errAtoi != nil || days <= 0 {
			return 0, fmt.Errorf("invalid period %q", raw)
		}
		return time.Duration(days) * 24 * time.Hour, nil
	}
	d, errParse := time.ParseDuration(raw)
	if errParse != nil || d <= 0 {
		return 0, fmt.Errorf("invalid period %q", raw)
	}
	return d, nil
}

// filterClause builds the optional equality filters shared by the queries.
func filterClause(in QueryInput, params map[string]string) string {
	var sb strings.Builder
	add := func(name, column, value string) {
		if value == "" {
			return
		}
		params[name] = value
		sb.WriteString(" AND " + column + " = {" + name + ":String}")
	}
	add("model", "model", in.Model)
	add("provider", "provider", in.Provider)
	add("key", "api_key_hash", in.Key)
	add("client", "client", in.Client)
	add("session", "session_id", in.Session)
	if in.Auth != "" {
		params["auth"] = in.Auth
		sb.WriteString(" AND (auth_id = {auth:String} OR auth_email = {auth:String})")
	}
	switch in.Status {
	case "2xx", "4xx", "5xx":
		params["status_class"] = in.Status[:1]
		sb.WriteString(" AND intDiv(status, 100) = {status_class:UInt16}")
	case "failed":
		sb.WriteString(" AND failed = 1")
	case "ok":
		sb.WriteString(" AND failed = 0")
	}
	return sb.String()
}

// BuildQuery turns a validated input into SQL plus bound parameters.
func BuildQuery(in QueryInput) (Query, error) {
	params := map[string]string{"from": formatTS(in.From), "to": formatTS(in.To)}
	window := "ts >= {from:DateTime64(3)} AND ts < {to:DateTime64(3)}"
	switch in.Name {
	case "requests":
		params["limit"] = strconv.Itoa(in.Limit)
		where := window + filterClause(in, params)
		if in.CursorTS != "" {
			params["cursor_ts"] = in.CursorTS
			params["cursor_id"] = in.CursorID
			where += " AND (ts, request_id) < ({cursor_ts:DateTime64(3)}, {cursor_id:String})"
		}
		return Query{SQL: "SELECT " + strings.Join(listColumns, ", ") + " FROM requests WHERE " + where +
			" ORDER BY ts DESC, request_id DESC LIMIT {limit:UInt32}", Params: params}, nil
	case "request":
		if in.ID == "" {
			return Query{}, fmt.Errorf("id is required")
		}
		return Query{SQL: "SELECT " + strings.Join(detailColumns, ", ") + " FROM requests WHERE request_id = {id:String} LIMIT 1",
			Params: map[string]string{"id": in.ID}}, nil
	case "insights_summary":
		params["prev_from"] = formatTS(in.From.Add(-in.To.Sub(in.From)))
		return Query{SQL: "SELECT ts >= {from:DateTime64(3)} AS current, count() AS requests, countIf(failed = 0) AS succeeded, countIf(failed = 1) AS failed_requests," +
			" sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens, sum(reasoning_tokens) AS reasoning_tokens," +
			" sum(cache_read_tokens) AS cache_read_tokens, sum(cache_write_tokens) AS cache_write_tokens, sum(total_tokens) AS total_tokens," +
			" quantileIf(0.5)(latency_ms, latency_ms > 0) AS latency_p50, quantileIf(0.95)(latency_ms, latency_ms > 0) AS latency_p95," +
			" quantileIf(0.5)(ttft_ms, ttft_ms > 0) AS ttft_p50" +
			" FROM requests WHERE ts >= {prev_from:DateTime64(3)} AND ts < {to:DateTime64(3)}" + filterClause(in, params) +
			" GROUP BY current", Params: params}, nil
	case "insights_series":
		seconds := bucketSeconds(in.To.Sub(in.From))
		return Query{SQL: "SELECT toStartOfInterval(ts, INTERVAL " + strconv.Itoa(seconds) + " SECOND) AS bucket, model, sum(total_tokens) AS tokens," +
			" sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens, sum(cache_read_tokens) AS cache_read_tokens," +
			" sum(cache_write_tokens) AS cache_write_tokens, count() AS requests" +
			" FROM requests WHERE " + window + filterClause(in, params) +
			" GROUP BY bucket, model ORDER BY bucket, model", Params: params}, nil
	case "insights_breakdown":
		column, ok := breakdownColumns[in.By]
		if !ok {
			return Query{}, fmt.Errorf("invalid by %q", in.By)
		}
		params["prev_from"] = formatTS(in.From.Add(-in.To.Sub(in.From)))
		return Query{SQL: "SELECT " + column + " AS key, sumIf(total_tokens, ts >= {from:DateTime64(3)}) AS tokens," +
			" countIf(ts >= {from:DateTime64(3)}) AS requests, countIf(ts >= {from:DateTime64(3)} AND failed = 1) AS failed_requests," +
			" sumIf(total_tokens, ts < {from:DateTime64(3)}) AS prev_tokens, countIf(ts < {from:DateTime64(3)}) AS prev_requests," +
			" quantileIf(0.95)(latency_ms, ts >= {from:DateTime64(3)} AND latency_ms > 0) AS latency_p95" +
			" FROM requests WHERE ts >= {prev_from:DateTime64(3)} AND ts < {to:DateTime64(3)}" + filterClause(in, params) +
			" GROUP BY key ORDER BY tokens DESC, requests DESC LIMIT " + strconv.Itoa(breakdownLimit), Params: params}, nil
	case "costs_summary":
		// Slices: 0 previous window, 1 current but older than 60m, 2 within 60m, 3 within 15m, 4 within 5m.
		params["prev_from"] = formatTS(in.From.Add(-in.To.Sub(in.From)))
		params["burn_60"] = formatTS(in.To.Add(-burnSlices[2]))
		params["burn_15"] = formatTS(in.To.Add(-burnSlices[1]))
		params["burn_5"] = formatTS(in.To.Add(-burnSlices[0]))
		return Query{SQL: "SELECT multiIf(ts < {from:DateTime64(3)}, 0, ts < {burn_60:DateTime64(3)}, 1, ts < {burn_15:DateTime64(3)}, 2," +
			" ts < {burn_5:DateTime64(3)}, 3, 4) AS slice, model, count() AS requests," +
			" sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens, sum(cache_read_tokens) AS cache_read_tokens," +
			" sum(cache_write_tokens) AS cache_write_tokens" +
			" FROM requests WHERE ts >= {prev_from:DateTime64(3)} AND ts < {to:DateTime64(3)}" + filterClause(in, params) +
			" GROUP BY slice, model ORDER BY slice, model", Params: params}, nil
	case "costs_series":
		column, ok := costGroupColumns[in.By]
		if !ok || in.By == "provider" {
			return Query{}, fmt.Errorf("invalid group %q", in.By)
		}
		seconds := bucketSeconds(in.To.Sub(in.From))
		return Query{SQL: "SELECT toStartOfInterval(ts, INTERVAL " + strconv.Itoa(seconds) + " SECOND) AS bucket, " + column + " AS key, model," +
			" count() AS requests, sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens," +
			" sum(cache_read_tokens) AS cache_read_tokens, sum(cache_write_tokens) AS cache_write_tokens" +
			" FROM requests WHERE " + window + filterClause(in, params) +
			" GROUP BY bucket, key, model ORDER BY bucket, key, model", Params: params}, nil
	case "costs_breakdown":
		column, ok := costGroupColumns[in.By]
		if !ok {
			return Query{}, fmt.Errorf("invalid by %q", in.By)
		}
		return Query{SQL: "SELECT " + column + " AS key, model, count() AS requests," +
			" sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens," +
			" sum(cache_read_tokens) AS cache_read_tokens, sum(cache_write_tokens) AS cache_write_tokens" +
			" FROM requests WHERE " + window + filterClause(in, params) +
			" GROUP BY key, model", Params: params}, nil
	case "archive_stats":
		if in.Database == "" {
			return Query{}, fmt.Errorf("database is required")
		}
		return Query{SQL: "SELECT count() AS rows, min(ts) AS oldest, max(ts) AS newest," +
			" (SELECT sum(bytes_on_disk) FROM system.parts WHERE database = {db:String} AND table = 'requests' AND active) AS bytes_on_disk" +
			" FROM requests", Params: map[string]string{"db": in.Database}}, nil
	case "insights_failures":
		return Query{SQL: "SELECT f.model AS model, f.provider AS provider, f.cause AS cause, f.count AS count, t.total AS total, f.sample AS sample" +
			" FROM (SELECT model, provider, if(failure_code != '', failure_code, toString(if(upstream_status > 0, upstream_status, status))) AS cause," +
			" count() AS count, any(error) AS sample FROM requests WHERE failed = 1 AND " + window + filterClause(in, params) + " GROUP BY model, provider, cause) AS f" +
			" INNER JOIN (SELECT model, provider, count() AS total FROM requests WHERE " + window + filterClause(in, params) + " GROUP BY model, provider) AS t" +
			" ON f.model = t.model AND f.provider = t.provider ORDER BY count DESC LIMIT " + strconv.Itoa(failuresLimit), Params: params}, nil
	}
	return Query{}, fmt.Errorf("unknown query %q", in.Name)
}

// bucketSeconds picks the series bucket from the range: 5m up to 6h, 1h up to 3d, else 1d.
func bucketSeconds(span time.Duration) int {
	switch {
	case span <= 6*time.Hour:
		return 300
	case span <= 3*24*time.Hour:
		return 3600
	default:
		return 86400
	}
}

// QueryRows runs a SELECT with FORMAT JSONEachRow and decodes each line.
func (c *Client) QueryRows(ctx context.Context, q Query) ([]map[string]any, error) {
	values := url.Values{}
	if c.settings.Database != "" {
		values.Set("database", c.settings.Database)
	}
	values.Set("output_format_json_quote_64bit_integers", "0")
	values.Set("default_format", "JSONEachRow")
	names := make([]string, 0, len(q.Params))
	for name := range q.Params {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		values.Set("param_"+name, q.Params[name])
	}
	req, errNew := http.NewRequestWithContext(ctx, http.MethodPost, c.settings.URL+"/?"+values.Encode(), strings.NewReader(q.SQL))
	if errNew != nil {
		return nil, errNew
	}
	if c.settings.Username != "" {
		req.Header.Set("X-ClickHouse-User", c.settings.Username)
		req.Header.Set("X-ClickHouse-Key", c.settings.Password)
	}
	resp, errDo := c.http.Do(req)
	if errDo != nil {
		return nil, errDo
	}
	defer func() {
		if errClose := resp.Body.Close(); errClose != nil {
			_ = errClose
		}
	}()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
		return nil, fmt.Errorf("clickhouse HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	body, errRead := io.ReadAll(resp.Body)
	if errRead != nil {
		return nil, errRead
	}
	rows := make([]map[string]any, 0, 16)
	for _, line := range strings.Split(string(body), "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		var row map[string]any
		if errDecode := json.Unmarshal([]byte(line), &row); errDecode != nil {
			return nil, fmt.Errorf("decode row: %w", errDecode)
		}
		rows = append(rows, row)
	}
	return rows, nil
}

// redactHeadersColumn re-applies the sink's header redaction to a stored
// headers JSON object so older rows and future allowlist changes stay safe.
func redactHeadersColumn(raw any) any {
	text, ok := raw.(string)
	if !ok || text == "" {
		return raw
	}
	var headers map[string]string
	if errDecode := json.Unmarshal([]byte(text), &headers); errDecode != nil {
		return raw
	}
	for key := range headers {
		if redactedHeaders[strings.ToLower(key)] {
			headers[key] = "[redacted]"
		}
	}
	encoded, errMarshal := json.Marshal(headers)
	if errMarshal != nil {
		return raw
	}
	return string(encoded)
}
