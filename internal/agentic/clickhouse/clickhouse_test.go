package clickhouse

import (
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/interfaces"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/logging"
	"github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/usage"
)

// fakeCH records every HTTP call and can be told to fail.
type fakeCH struct {
	mu       sync.Mutex
	queries  []string
	bodies   []string
	inserted []map[string]any
	fail     bool
}

func (f *fakeCH) handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		if f.fail {
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = w.Write([]byte("boom"))
			return
		}
		query := r.URL.Query().Get("query")
		var body []byte
		if r.Header.Get("Content-Encoding") == "gzip" {
			gz, errGz := gzip.NewReader(r.Body)
			if errGz != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			body, _ = io.ReadAll(gz)
		} else {
			body, _ = io.ReadAll(r.Body)
		}
		if query == "" {
			query = string(body)
		}
		f.queries = append(f.queries, query)
		f.bodies = append(f.bodies, string(body))
		if strings.HasPrefix(query, "INSERT INTO") {
			for _, line := range strings.Split(strings.TrimSpace(string(body)), "\n") {
				var row map[string]any
				if errDecode := json.Unmarshal([]byte(line), &row); errDecode == nil {
					f.inserted = append(f.inserted, row)
				}
			}
		}
		w.WriteHeader(http.StatusOK)
	})
}

func testSettings(t *testing.T, url string) Settings {
	t.Helper()
	bodies := true
	cfg := &config.Config{AuthDir: t.TempDir()}
	cfg.ClickHouse = &config.ClickHouseConfig{Enabled: true, URL: url + "/", Username: "u", Password: "p", Bodies: &bodies,
		BatchSize: 2, FlushInterval: "1s", RetentionDays: 30, MaxBodyBytes: 64}
	s := Resolve(cfg)
	if !s.Enabled || s.URL != url || s.Database != defaultDatabase || s.BatchSize != 2 || s.FlushInterval != time.Second || s.MaxBodyBytes != 64 {
		t.Fatalf("settings = %#v", s)
	}
	if !strings.HasSuffix(s.SpoolDir, filepath.Join(filepath.Base(cfg.AuthDir), "clickhouse-spool")) {
		t.Fatalf("spool dir = %s", s.SpoolDir)
	}
	return s
}

func TestResolveDisabledWithoutURL(t *testing.T) {
	cfg := &config.Config{}
	cfg.ClickHouse = &config.ClickHouseConfig{Enabled: true}
	if Resolve(cfg).Enabled {
		t.Fatal("enabled without url")
	}
	if Resolve(nil).Enabled {
		t.Fatal("enabled with nil config")
	}
}

func TestEnsureSchemaAndInsert(t *testing.T) {
	fake := &fakeCH{}
	server := httptest.NewServer(fake.handler())
	defer server.Close()
	settings := testSettings(t, server.URL)
	client := NewClient(settings)
	if errSchema := EnsureSchema(context.Background(), client, settings); errSchema != nil {
		t.Fatalf("schema: %v", errSchema)
	}
	if len(fake.queries) != 2 || !strings.HasPrefix(fake.queries[0], "CREATE DATABASE IF NOT EXISTS agentic_proxy") ||
		!strings.Contains(fake.queries[1], "CREATE TABLE IF NOT EXISTS agentic_proxy.requests") || !strings.Contains(fake.queries[1], "INTERVAL 30 DAY") {
		t.Fatalf("queries = %#v", fake.queries)
	}
	payload, _ := Encode([]*Row{{RequestID: "r1", Provider: "claude"}})
	if errInsert := client.InsertJSONEachRow(context.Background(), tableRequests, payload); errInsert != nil {
		t.Fatalf("insert: %v", errInsert)
	}
	if len(fake.inserted) != 1 || fake.inserted[0]["request_id"] != "r1" {
		t.Fatalf("inserted = %#v", fake.inserted)
	}
	if !strings.Contains(fake.queries[2], "INSERT INTO requests FORMAT JSONEachRow") {
		t.Fatalf("insert query = %q", fake.queries[2])
	}
}

func TestSinkSpoolsOnFailureAndReplays(t *testing.T) {
	fake := &fakeCH{fail: true}
	server := httptest.NewServer(fake.handler())
	defer server.Close()
	settings := testSettings(t, server.URL)
	spool, _ := NewSpool(settings.SpoolDir, settings.SpoolMaxBytes)
	sink := NewSink(settings, NewClient(settings), spool)
	sink.Enqueue(&Row{RequestID: "a"})
	sink.Enqueue(&Row{RequestID: "b"})
	sink.Flush(context.Background())
	if files := spool.Files(); len(files) != 1 {
		t.Fatalf("spool files = %v, want 1 after failed insert", files)
	}
	if st := sink.Stats(); st.Spooled != 2 || st.Healthy {
		t.Fatalf("stats = %#v", st)
	}
	fake.mu.Lock()
	fake.fail = false
	fake.mu.Unlock()
	sink.ReplaySpool(context.Background())
	if files := spool.Files(); len(files) != 0 {
		t.Fatalf("spool files after replay = %v", files)
	}
	if len(fake.inserted) != 2 || fake.inserted[1]["request_id"] != "b" {
		t.Fatalf("inserted = %#v", fake.inserted)
	}
	sink.Enqueue(&Row{RequestID: "c"})
	sink.Flush(context.Background())
	if st := sink.Stats(); st.Inserted != 1 || !st.Healthy {
		t.Fatalf("stats after direct insert = %#v", st)
	}
	sink.Close()
}

func TestSpoolTrimsOldest(t *testing.T) {
	spool, errSpool := NewSpool(t.TempDir(), 40)
	if errSpool != nil {
		t.Fatalf("spool: %v", errSpool)
	}
	for i := 0; i < 4; i++ {
		if errPut := spool.Put(bytes.Repeat([]byte("x"), 20)); errPut != nil {
			t.Fatalf("put: %v", errPut)
		}
	}
	if files := spool.Files(); len(files) != 2 {
		t.Fatalf("files = %d, want 2 kept under the 40 byte cap", len(files))
	}
}

func TestJoinerMergesInEitherOrderAndSweeps(t *testing.T) {
	var emitted []*Row
	joiner := NewJoiner(func(r *Row) { emitted = append(emitted, r) }, func(id string) string { return id + "@example.com" })
	base := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	now := base
	joiner.now = func() time.Time { return now }

	record := usage.Record{TraceID: "r1", Provider: "claude", Model: "claude-fable-5-1", AuthID: "acct", SessionID: "s1", APIKey: "k",
		Detail:          usage.Detail{InputTokens: 10, OutputTokens: 5, CacheReadTokens: 100, CacheCreationTokens: 20},
		ResponseHeaders: http.Header{"Anthropic-Ratelimit-Unified-7d-Utilization": {"0.4"}, "Content-Type": {"json"}}}
	joiner.AddRow(&Row{RequestID: "r1"})
	joiner.HandleUsage(context.Background(), record)
	if len(emitted) != 1 || emitted[0].UsageJoined != 1 || emitted[0].AuthEmail != "acct@example.com" || emitted[0].CacheReadTokens != 100 ||
		emitted[0].TotalTokens != 135 || !strings.Contains(emitted[0].QuotaSignals, "7d-Utilization") || strings.Contains(emitted[0].QuotaSignals, "Content-Type") {
		t.Fatalf("row then usage: %#v", emitted)
	}
	record.TraceID = "r2"
	record.Failed = true
	record.Fail = usage.Failure{StatusCode: 429, Body: "rate limited", Code: "quota"}
	joiner.HandleUsage(context.Background(), record)
	joiner.AddRow(&Row{RequestID: "r2"})
	if len(emitted) != 2 || emitted[1].Failed != 1 || emitted[1].UpstreamStatus != 429 || emitted[1].FailureCode != "quota" {
		t.Fatalf("usage then row: %#v", emitted)
	}
	joiner.AddRow(&Row{RequestID: "r3"})
	joiner.Sweep()
	if len(emitted) != 2 {
		t.Fatal("row emitted before hold expired")
	}
	now = base.Add(rowHold)
	joiner.Sweep()
	if len(emitted) != 3 || emitted[2].UsageJoined != 0 {
		t.Fatalf("after sweep: %#v", emitted)
	}
	joiner.HandleUsage(context.Background(), usage.Record{TraceID: "stale"})
	now = base.Add(usageHold + rowHold)
	joiner.Sweep()
	if rows, usages := joiner.Pending(); rows != 0 || usages != 0 {
		t.Fatalf("pending = %d/%d", rows, usages)
	}
	joiner.AddRow(&Row{})
	if len(emitted) != 4 {
		t.Fatal("row without id should emit immediately")
	}
}

type fakeFileLogger struct {
	enabled bool
	calls   []string
}

func (f *fakeFileLogger) IsEnabled() bool   { return f.enabled }
func (f *fakeFileLogger) SetEnabled(v bool) { f.enabled = v }
func (f *fakeFileLogger) LogRequest(url, method string, _ map[string][]string, _ []byte, _ int, _ map[string][]string, _, _, _, _, _ []byte, _ []*interfaces.ErrorMessage, _ string, _, _ time.Time) error {
	f.calls = append(f.calls, "LogRequest "+url)
	return nil
}
func (f *fakeFileLogger) LogStreamingRequest(url, _ string, _ map[string][]string, _ []byte, _ string) (logging.StreamingLogWriter, error) {
	f.calls = append(f.calls, "LogStreamingRequest "+url)
	return &logging.NoOpStreamingLogWriter{}, nil
}

func TestCompositeLoggerBuildsRows(t *testing.T) {
	settings := Settings{Enabled: true, Bodies: true, MaxBodyBytes: 32}
	var emitted []*Row
	joiner := NewJoiner(func(r *Row) { emitted = append(emitted, r) }, nil)
	file := &fakeFileLogger{}
	composite := NewComposite(file, NewRequestLogger(settings, joiner))
	if !composite.IsEnabled() {
		t.Fatal("composite should be enabled by clickhouse side")
	}
	reqHeaders := map[string][]string{"Authorization": {"Bearer secret-key"}, "User-Agent": {"claude-cli/2.1.0"}, "X-Claude-Code-Session-Id": {"sess-1"}}
	respHeaders := map[string][]string{"Set-Cookie": {"x"}, "X-Codex-Primary-Used-Percent": {"12"}}
	start := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	errLog := composite.LogRequestWithOptionsAndAllSources("/v1/messages", "POST", reqHeaders, []byte(`{"model":"claude-fable-5-1","messages":[]}`), 200, respHeaders,
		[]byte(`{"ok":true}`), nil, nil, []byte("upstream req"), nil, []byte("upstream resp"), nil, nil, nil,
		[]*interfaces.ErrorMessage{{StatusCode: 529, Error: errors.New("overloaded")}}, false, "req-1", start, start.Add(1500*time.Millisecond))
	if errLog != nil {
		t.Fatalf("log: %v", errLog)
	}
	if len(file.calls) != 1 || file.calls[0] != "LogRequest /v1/messages" {
		t.Fatalf("file logger calls = %v", file.calls)
	}
	joiner.AddRow(nil)
	rows, _ := joiner.Pending()
	if rows != 1 {
		t.Fatalf("pending rows = %d", rows)
	}
	joiner.now = func() time.Time { return time.Now().Add(time.Minute) }
	joiner.Sweep()
	if len(emitted) != 1 {
		t.Fatalf("emitted = %d", len(emitted))
	}
	row := emitted[0]
	if row.Client != "claude-code" || row.SessionID != "sess-1" || row.APIKeyHash == "" || row.Transport != "http" {
		t.Fatalf("row identity = %#v", row)
	}
	if !strings.Contains(row.RequestHeaders, `"Authorization":"[redacted]"`) || strings.Contains(row.RequestHeaders, "secret-key") {
		t.Fatalf("headers not redacted: %s", row.RequestHeaders)
	}
	if !strings.Contains(row.RequestBody, "[truncated") || row.ResponseBody != `{"ok":true}` || row.UpstreamRequest != "upstream req" {
		t.Fatalf("bodies = %q / %q / %q", row.RequestBody, row.ResponseBody, row.UpstreamRequest)
	}
	if row.Failed != 1 || row.UpstreamStatus != 529 || row.Error != "overloaded" || row.LatencyMS != 1500 {
		t.Fatalf("failure fields = %#v", row)
	}
	if !strings.Contains(row.QuotaSignals, "X-Codex-Primary-Used-Percent") || row.TS != "2026-12-05 12:00:00.000" {
		t.Fatalf("signals/ts = %q %q", row.QuotaSignals, row.TS)
	}

	// Streaming path multiplexes to both loggers and reassembles chunks.
	file.enabled = true
	writer, errStream := composite.LogStreamingRequest("/v1/responses", "POST", reqHeaders, []byte("{}"), "req-2")
	if errStream != nil {
		t.Fatalf("stream: %v", errStream)
	}
	if len(file.calls) != 2 {
		t.Fatalf("file logger should receive the streaming request: %v", file.calls)
	}
	_ = writer.WriteStatus(200, respHeaders)
	writer.WriteChunkAsync([]byte("data: hello\n"))
	writer.WriteChunkAsync(bytes.Repeat([]byte("x"), 100))
	_ = writer.WriteAPIRequest([]byte("up-req"))
	_ = writer.WriteAPIResponseErrors(nil)
	_ = writer.Close()
	_ = writer.Close()
	joiner.now = func() time.Time { return time.Now().Add(3 * time.Minute) }
	joiner.Sweep()
	if len(emitted) != 2 {
		t.Fatalf("emitted after stream = %d", len(emitted))
	}
	stream := emitted[1]
	if stream.Transport != "stream" || !strings.HasPrefix(stream.ResponseBody, "data: hello") || !strings.Contains(stream.ResponseBody, "[truncated") || stream.UpstreamRequest != "up-req" || stream.Status != 200 {
		t.Fatalf("stream row = %#v", stream)
	}

	composite.SetClickHouseEnabled(false)
	composite.SetEnabled(false)
	if composite.IsEnabled() {
		t.Fatal("composite should be disabled when both sides are off")
	}
	noop, _ := composite.LogStreamingRequest("/v1/x", "POST", nil, nil, "req-3")
	if _, ok := noop.(*logging.NoOpStreamingLogWriter); !ok {
		t.Fatalf("expected noop writer, got %T", noop)
	}
}

func TestClassifyClientAndHelpers(t *testing.T) {
	cases := map[string]string{"claude-cli/2.1 (external)": "claude-code", "codex_cli_rs/0.9": "codex", "T3Code/1.0": "t3code", "curl/8": "other", "": "unknown"}
	for ua, want := range cases {
		if got := classifyClient(ua); got != want {
			t.Fatalf("classifyClient(%q) = %q, want %q", ua, got, want)
		}
	}
	if hashAPIKey("") != "" || len(hashAPIKey("abc")) != 16 {
		t.Fatal("hashAPIKey")
	}
	if got := truncateBody([]byte("abcdef"), 3); got != "abc\n...[truncated 3 bytes]" {
		t.Fatalf("truncate = %q", got)
	}
}

func TestStatusRouteWhenDisabled(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	var svc *Service
	svc.RegisterRoutes(router.Group("/v8/management"))
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v8/management/agentic/clickhouse/status", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	var body map[string]any
	if errUnmarshal := json.Unmarshal(rec.Body.Bytes(), &body); errUnmarshal != nil {
		t.Fatalf("unmarshal: %v", errUnmarshal)
	}
	if enabled, ok := body["enabled"].(bool); !ok || enabled {
		t.Fatalf("body = %s, want enabled=false", rec.Body.String())
	}
}

func TestSinkStatsTrackFlushAndErrors(t *testing.T) {
	fake := &fakeCH{fail: true}
	server := httptest.NewServer(fake.handler())
	defer server.Close()
	settings := testSettings(t, server.URL)
	spool, _ := NewSpool(settings.SpoolDir, settings.SpoolMaxBytes)
	sink := NewSink(settings, NewClient(settings), spool)
	fixed := time.Date(2026, 12, 7, 10, 0, 0, 0, time.UTC)
	sink.now = func() time.Time { return fixed }
	sink.Enqueue(&Row{RequestID: "a"})
	sink.Flush(context.Background())
	st := sink.Stats()
	if st.Failed != 1 || st.LastError == "" || st.LastFlush != "" || st.SpoolFiles != 1 {
		t.Fatalf("stats after failure = %#v", st)
	}
	fake.mu.Lock()
	fake.fail = false
	fake.mu.Unlock()
	sink.ReplaySpool(context.Background())
	st = sink.Stats()
	if st.Failed != 1 || st.LastError != "" || st.LastFlush != "2026-12-07T10:00:00Z" || st.SpoolFiles != 0 {
		t.Fatalf("stats after replay = %#v", st)
	}
	sink.Close()
}
