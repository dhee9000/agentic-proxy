package clickhouse

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
)

var queryNow = time.Date(2026, 12, 7, 12, 0, 0, 0, time.UTC)

func TestParseQueryInput(t *testing.T) {
	t.Parallel()
	tests := []struct {
		name    string
		query   string
		wantErr bool
		check   func(t *testing.T, in QueryInput)
	}{
		{name: "defaults", query: "", check: func(t *testing.T, in QueryInput) {
			if in.Limit != defaultQueryLimit || !in.To.Equal(queryNow) || !in.From.Equal(queryNow.Add(-24*time.Hour)) {
				t.Fatalf("unexpected defaults: %+v", in)
			}
		}},
		{name: "period days", query: "period=7d", check: func(t *testing.T, in QueryInput) {
			if !in.From.Equal(queryNow.Add(-7 * 24 * time.Hour)) {
				t.Fatalf("from = %s", in.From)
			}
		}},
		{name: "explicit range wins", query: "period=1h&from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z", check: func(t *testing.T, in QueryInput) {
			if in.From.Day() != 1 || in.To.Day() != 2 {
				t.Fatalf("range = %s..%s", in.From, in.To)
			}
		}},
		{name: "limit clamped", query: "limit=999", check: func(t *testing.T, in QueryInput) {
			if in.Limit != maxQueryLimit {
				t.Fatalf("limit = %d", in.Limit)
			}
		}},
		{name: "cursor", query: "cursor=2026-12-07T10:00:00.250Z%7Cabc", check: func(t *testing.T, in QueryInput) {
			if in.CursorTS != "2026-12-07 10:00:00.250" || in.CursorID != "abc" {
				t.Fatalf("cursor = %q %q", in.CursorTS, in.CursorID)
			}
		}},
		{name: "bad cursor", query: "cursor=nonsense", wantErr: true},
		{name: "bad limit", query: "limit=0", wantErr: true},
		{name: "bad status", query: "status=3xx", wantErr: true},
		{name: "bad period", query: "period=soon", wantErr: true},
		{name: "inverted range", query: "from=2026-12-07T13:00:00Z", wantErr: true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			values, _ := url.ParseQuery(tc.query)
			in, err := ParseQueryInput("requests", values, queryNow)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error")
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			tc.check(t, in)
		})
	}
}

func TestBuildQuery(t *testing.T) {
	t.Parallel()
	base := QueryInput{From: queryNow.Add(-time.Hour), To: queryNow, Limit: 50}
	tests := []struct {
		name       string
		in         QueryInput
		wantErr    bool
		wantSQL    []string // substrings that must appear
		rejectSQL  []string // substrings that must not appear
		wantParams map[string]string
	}{
		{
			name: "requests with every filter",
			in: func() QueryInput {
				in := base
				in.Name = "requests"
				in.Model = "claude-fable-5-1"
				in.Provider = "claude"
				in.Auth = "me@example.com"
				in.Key = "deadbeef"
				in.Client = "claude-code"
				in.Status = "4xx"
				in.Session = "sess'; DROP TABLE requests; --"
				in.CursorTS = "2026-12-07 11:30:00.000"
				in.CursorID = "0193"
				return in
			}(),
			wantSQL: []string{
				"model = {model:String}", "provider = {provider:String}", "api_key_hash = {key:String}",
				"client = {client:String}", "session_id = {session:String}",
				"(auth_id = {auth:String} OR auth_email = {auth:String})",
				"intDiv(status, 100) = {status_class:UInt16}",
				"(ts, request_id) < ({cursor_ts:DateTime64(3)}, {cursor_id:String})",
				"ORDER BY ts DESC, request_id DESC LIMIT {limit:UInt32}",
			},
			rejectSQL: []string{"DROP TABLE", "request_body", "me@example.com", "deadbeef"},
			wantParams: map[string]string{
				"from": "2026-12-07 11:00:00.000", "to": "2026-12-07 12:00:00.000", "limit": "50",
				"model": "claude-fable-5-1", "provider": "claude", "auth": "me@example.com", "key": "deadbeef",
				"client": "claude-code", "status_class": "4", "session": "sess'; DROP TABLE requests; --",
				"cursor_ts": "2026-12-07 11:30:00.000", "cursor_id": "0193",
			},
		},
		{
			name: "requests failed filter needs no param",
			in: func() QueryInput {
				in := base
				in.Name = "requests"
				in.Status = "failed"
				return in
			}(),
			wantSQL:    []string{"AND failed = 1"},
			wantParams: map[string]string{"from": "2026-12-07 11:00:00.000", "to": "2026-12-07 12:00:00.000", "limit": "50"},
		},
		{
			name:       "request by id",
			in:         QueryInput{Name: "request", ID: "0193-abc"},
			wantSQL:    []string{"request_body", "response_body", "upstream_request", "request_id = {id:String} LIMIT 1"},
			wantParams: map[string]string{"id": "0193-abc"},
		},
		{name: "request without id", in: QueryInput{Name: "request"}, wantErr: true},
		{name: "archive stats without database", in: QueryInput{Name: "archive_stats"}, wantErr: true},
		{
			name: "archive stats binds the database",
			in:   QueryInput{Name: "archive_stats", Database: "agentic'; DROP DATABASE x; --"},
			wantSQL: []string{
				"count() AS rows", "min(ts) AS oldest", "max(ts) AS newest",
				"sum(bytes_on_disk) FROM system.parts WHERE database = {db:String} AND table = 'requests' AND active",
				"FROM requests",
			},
			rejectSQL:  []string{"DROP DATABASE", "{from:", "{to:"},
			wantParams: map[string]string{"db": "agentic'; DROP DATABASE x; --"},
		},
		{
			name: "summary compares previous period",
			in: func() QueryInput {
				in := base
				in.Name = "insights_summary"
				return in
			}(),
			wantSQL:    []string{"ts >= {from:DateTime64(3)} AS current", "quantileIf(0.95)(latency_ms", "ts >= {prev_from:DateTime64(3)}", "GROUP BY current"},
			wantParams: map[string]string{"from": "2026-12-07 11:00:00.000", "to": "2026-12-07 12:00:00.000", "prev_from": "2026-12-07 10:00:00.000"},
		},
		{
			name: "series bucket 5m for one hour",
			in: func() QueryInput {
				in := base
				in.Name = "insights_series"
				return in
			}(),
			wantSQL: []string{"INTERVAL 300 SECOND", "GROUP BY bucket, model"},
		},
		{
			name: "series bucket 1d for a month",
			in: func() QueryInput {
				in := base
				in.Name = "insights_series"
				in.From = queryNow.Add(-30 * 24 * time.Hour)
				return in
			}(),
			wantSQL: []string{"INTERVAL 86400 SECOND"},
		},
		{
			name: "breakdown by key",
			in: func() QueryInput {
				in := base
				in.Name = "insights_breakdown"
				in.By = "key"
				return in
			}(),
			wantSQL: []string{"SELECT api_key_hash AS key", "sumIf(total_tokens, ts < {from:DateTime64(3)}) AS prev_tokens", "LIMIT 50"},
		},
		{
			name: "breakdown by status casts",
			in: func() QueryInput {
				in := base
				in.Name = "insights_breakdown"
				in.By = "status"
				return in
			}(),
			wantSQL: []string{"SELECT toString(status) AS key"},
		},
		{
			name: "breakdown rejects unknown dimension",
			in: func() QueryInput {
				in := base
				in.Name = "insights_breakdown"
				in.By = "auth_email; --"
				return in
			}(),
			wantErr: true,
		},
		{
			name: "failures join totals",
			in: func() QueryInput {
				in := base
				in.Name = "insights_failures"
				in.Provider = "codex"
				return in
			}(),
			wantSQL:    []string{"WHERE failed = 1 AND", "INNER JOIN", "provider = {provider:String}", "ORDER BY count DESC"},
			wantParams: map[string]string{"from": "2026-12-07 11:00:00.000", "to": "2026-12-07 12:00:00.000", "provider": "codex"},
		},
		{name: "unknown query", in: QueryInput{Name: "drop_everything"}, wantErr: true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			q, err := BuildQuery(tc.in)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error, got %q", q.SQL)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			for _, want := range tc.wantSQL {
				if !strings.Contains(q.SQL, want) {
					t.Errorf("SQL missing %q:\n%s", want, q.SQL)
				}
			}
			for _, reject := range tc.rejectSQL {
				if strings.Contains(q.SQL, reject) {
					t.Errorf("SQL must not contain %q:\n%s", reject, q.SQL)
				}
			}
			if tc.wantParams != nil {
				if len(q.Params) != len(tc.wantParams) {
					t.Errorf("params = %v, want %v", q.Params, tc.wantParams)
				}
				for key, want := range tc.wantParams {
					if got := q.Params[key]; got != want {
						t.Errorf("param %s = %q, want %q", key, got, want)
					}
				}
			}
		})
	}
}

// TestQueryRowsEncoding checks the HTTP shape: SQL in the body, params as
// param_<name> query fields, 64-bit integers unquoted, JSONEachRow decoded.
func TestQueryRowsEncoding(t *testing.T) {
	t.Parallel()
	var gotURL *url.URL
	var gotBody string
	var gotUser, gotKey string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotURL = r.URL
		body, _ := io.ReadAll(r.Body)
		gotBody = string(body)
		gotUser = r.Header.Get("X-ClickHouse-User")
		gotKey = r.Header.Get("X-ClickHouse-Key")
		_, _ = w.Write([]byte("{\"request_id\":\"a\",\"total_tokens\":12345678901234}\n{\"request_id\":\"b\",\"total_tokens\":2}\n\n"))
	}))
	defer server.Close()

	client := NewClient(Settings{URL: server.URL, Database: "agentic_proxy", Username: "agentic", Password: "pw"})
	rows, err := client.QueryRows(context.Background(), Query{SQL: "SELECT 1", Params: map[string]string{"model": "a b&c", "limit": "5"}})
	if err != nil {
		t.Fatalf("QueryRows: %v", err)
	}
	if gotBody != "SELECT 1" {
		t.Fatalf("body = %q", gotBody)
	}
	if gotUser != "agentic" || gotKey != "pw" {
		t.Fatalf("auth headers = %q %q", gotUser, gotKey)
	}
	values := gotURL.Query()
	if values.Get("param_model") != "a b&c" || values.Get("param_limit") != "5" {
		t.Fatalf("params = %v", values)
	}
	if values.Get("database") != "agentic_proxy" || values.Get("output_format_json_quote_64bit_integers") != "0" || values.Get("default_format") != "JSONEachRow" {
		t.Fatalf("settings = %v", values)
	}
	if len(rows) != 2 || rows[0]["request_id"] != "a" || asFloat(rows[0]["total_tokens"]) != 12345678901234 {
		t.Fatalf("rows = %v", rows)
	}
}

func TestQueryRowsUnreachable(t *testing.T) {
	t.Parallel()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte("Code: 60. DB::Exception: Unknown table"))
	}))
	defer server.Close()
	client := NewClient(Settings{URL: server.URL})
	if _, err := client.QueryRows(context.Background(), Query{SQL: "SELECT 1"}); err == nil || !strings.Contains(err.Error(), "Unknown table") {
		t.Fatalf("expected upstream error, got %v", err)
	}
}

func TestRedactHeadersColumn(t *testing.T) {
	t.Parallel()
	out := redactHeadersColumn(`{"Authorization":"Bearer sk-live","X-Api-Key":"k","Accept":"*/*"}`).(string)
	var headers map[string]string
	if errDecode := json.Unmarshal([]byte(out), &headers); errDecode != nil {
		t.Fatalf("decode: %v", errDecode)
	}
	if headers["Authorization"] != "[redacted]" || headers["X-Api-Key"] != "[redacted]" || headers["Accept"] != "*/*" {
		t.Fatalf("headers = %v", headers)
	}
	if got := redactHeadersColumn("not json"); got != "not json" {
		t.Fatalf("non-JSON passthrough = %v", got)
	}
}

func TestQueryRouteDisabledAndShapes(t *testing.T) {
	gin.SetMode(gin.TestMode)

	// Disabled sink: {"enabled": false}, still 200.
	var disabled *Service
	router := gin.New()
	disabled.RegisterRoutes(router.Group("/v8/management"))
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v8/management/agentic/clickhouse/query/requests", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"enabled":false`) {
		t.Fatalf("disabled route: %d %s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v8/management/agentic/clickhouse/query/nope", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("unknown query: %d", rec.Code)
	}

	// Enabled sink against a fake ClickHouse that answers canned rows.
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		sql := string(body)
		switch {
		case strings.Contains(sql, "AS current"):
			_, _ = w.Write([]byte("{\"current\":1,\"requests\":10,\"failed_requests\":1,\"total_tokens\":100}\n{\"current\":0,\"requests\":5,\"failed\":0,\"total_tokens\":40}\n"))
		case strings.Contains(sql, "AS key,"):
			_, _ = w.Write([]byte("{\"key\":\"m1\",\"tokens\":75,\"requests\":3}\n{\"key\":\"m2\",\"tokens\":25,\"requests\":1}\n"))
		case strings.Contains(sql, "request_body"):
			_, _ = w.Write([]byte("{\"request_id\":\"r1\",\"request_headers\":\"{\\\"Authorization\\\":\\\"Bearer x\\\"}\",\"upstream_request\":\"{}\",\"upstream_response\":\"{}\",\"upstream_status\":200}\n"))
		case strings.Contains(sql, "LIMIT {limit:UInt32}"):
			_, _ = w.Write([]byte("{\"ts\":\"2026-12-07 11:00:00.000\",\"request_id\":\"r1\"}\n{\"ts\":\"2026-12-07 10:00:00.000\",\"request_id\":\"r0\"}\n"))
		default:
			_, _ = w.Write([]byte("{\"model\":\"m\",\"provider\":\"p\",\"cause\":\"429\",\"count\":2,\"total\":8}\n"))
		}
	}))
	defer fake.Close()
	bodies := true
	cfg := &config.Config{ClickHouse: &config.ClickHouseConfig{Enabled: true, URL: fake.URL, Bodies: &bodies}}
	cfg.AuthDir = t.TempDir()
	svc, errNew := New(cfg, nil)
	if errNew != nil {
		t.Fatalf("New: %v", errNew)
	}
	router = gin.New()
	svc.RegisterRoutes(router.Group("/v8/management"))

	get := func(path string) (int, map[string]any) {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		var out map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec.Code, out
	}

	code, out := get("/v8/management/agentic/clickhouse/query/insights_summary?period=1h")
	if code != http.StatusOK || asFloat(out["current"].(map[string]any)["requests"]) != 10 || asFloat(out["previous"].(map[string]any)["requests"]) != 5 {
		t.Fatalf("summary: %d %v", code, out)
	}
	code, out = get("/v8/management/agentic/clickhouse/query/insights_breakdown?by=model")
	rows := out["rows"].([]any)
	if code != http.StatusOK || asFloat(rows[0].(map[string]any)["share"]) != 0.75 {
		t.Fatalf("breakdown: %d %v", code, out)
	}
	code, out = get("/v8/management/agentic/clickhouse/query/request?id=r1")
	row := out["row"].(map[string]any)
	if code != http.StatusOK || !strings.Contains(asString(row["request_headers"]), "[redacted]") || len(row["upstream"].([]any)) != 1 {
		t.Fatalf("request: %d %v", code, out)
	}
	code, out = get("/v8/management/agentic/clickhouse/query/requests?limit=2")
	if code != http.StatusOK || out["next_cursor"] != "2026-12-07 10:00:00.000|r0" {
		t.Fatalf("requests cursor: %d %v", code, out)
	}
	code, out = get("/v8/management/agentic/clickhouse/query/insights_failures")
	if code != http.StatusOK || asFloat(out["rows"].([]any)[0].(map[string]any)["rate"]) != 0.25 {
		t.Fatalf("failures: %d %v", code, out)
	}
	code, out = get("/v8/management/agentic/clickhouse/query/requests?status=teapot")
	if code != http.StatusBadRequest {
		t.Fatalf("bad input: %d %v", code, out)
	}

	// Unreachable ClickHouse: 503 with a clear message.
	fake.Close()
	code, out = get("/v8/management/agentic/clickhouse/query/requests")
	if code != http.StatusServiceUnavailable || out["error"] != "clickhouse_unavailable" {
		t.Fatalf("unreachable: %d %v", code, out)
	}
}
