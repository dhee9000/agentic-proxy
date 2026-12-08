package clickhouse

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/agentic/stats"
	"github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/usage"
)

type fakeRunner struct {
	rows []map[string]any
	err  error
	last Query
}

func (f *fakeRunner) QueryRows(_ context.Context, q Query) ([]map[string]any, error) {
	f.last = q
	return f.rows, f.err
}

func summaryRow(hour time.Time, model, keyHash string, requests, failed, input, cacheRead float64) map[string]any {
	return map[string]any{
		"hour": float64(hour.Unix()), "provider": "Claude", "model": model, "api_key_hash": keyHash,
		"requests": requests, "success": requests - failed, "failed_requests": failed,
		"input_tokens": input, "output_tokens": 10.0, "cache_read_tokens": cacheRead, "cache_write_tokens": 0.0,
		"reasoning_tokens": 5.0, "total_tokens": input + 10 + cacheRead,
	}
}

// TestSummaryProviderMatchesTracker feeds the same traffic to the tracker and
// to a fake ClickHouse and checks both answer the dashboard identically.
func TestSummaryProviderMatchesTracker(t *testing.T) {
	now := time.Date(2026, 12, 7, 15, 30, 0, 0, time.UTC)
	const alpha, beta = "sk-client-alpha-0001", "sk-client-beta-0002"
	h := func(d time.Duration) time.Time { return now.Add(d).Truncate(time.Hour) }

	tracker := stats.NewTracker(0)
	tracker.SetClock(func() time.Time { return now })
	ctx := context.Background()
	rec := func(model, key string, at time.Time, failed bool, input, cacheRead int64) usage.Record {
		return usage.Record{Provider: "claude", Model: model, APIKey: key, RequestedAt: at, Failed: failed,
			Detail: usage.Detail{InputTokens: input, OutputTokens: 10, CacheReadTokens: cacheRead, ReasoningTokens: 5}}
	}
	tracker.HandleUsage(ctx, rec("claude-fable-5-1", alpha, h(-2*time.Hour), false, 100, 1000))
	tracker.HandleUsage(ctx, rec("claude-fable-5-1", alpha, h(-2*time.Hour), true, 50, 0))
	tracker.HandleUsage(ctx, rec("gpt-5.5", beta, h(-30*time.Minute), false, 20, 0))
	tracker.HandleUsage(ctx, rec("gpt-5.5", "", h(-25*time.Hour), false, 1000, 0))

	runner := &fakeRunner{rows: []map[string]any{
		// Two requests in one cell, one failed: counters are pre-aggregated by ClickHouse.
		{"hour": float64(h(-2 * time.Hour).Unix()), "provider": "Claude", "model": "claude-fable-5-1", "api_key_hash": hashAPIKey(alpha),
			"requests": 2.0, "success": 1.0, "failed_requests": 1.0, "input_tokens": 150.0, "output_tokens": 20.0,
			"cache_read_tokens": 1000.0, "cache_write_tokens": 0.0, "reasoning_tokens": 10.0, "total_tokens": 1170.0},
		summaryRow(h(-30*time.Minute), "gpt-5.5", hashAPIKey(beta), 1, 0, 20, 0),
		summaryRow(h(-25*time.Hour), "gpt-5.5", "", 1, 0, 1000, 0),
	}}
	provider := newSummaryProvider(runner, []string{alpha, beta})
	provider.now = func() time.Time { return now }

	for _, q := range []stats.Query{
		{Period: stats.PeriodToday},
		{Period: stats.Period24h, Client: "sk-…0002"},
		{Period: stats.Period7d, OffsetMinutes: 330},
		{Period: stats.Period30d, OffsetMinutes: -300},
	} {
		want := tracker.Summarize(q)
		got, errSummary := provider.Summarize(ctx, q)
		if errSummary != nil {
			t.Fatalf("%s: %v", q.Period, errSummary)
		}
		if got.Source != stats.SourceClickHouse {
			t.Fatalf("%s: source = %q", q.Period, got.Source)
		}
		want.Source = got.Source
		wantJSON, _ := json.Marshal(want)
		gotJSON, _ := json.Marshal(got)
		if string(wantJSON) != string(gotJSON) {
			t.Fatalf("%s/%d/%q differ:\nmemory:     %s\nclickhouse: %s", q.Period, q.OffsetMinutes, q.Client, wantJSON, gotJSON)
		}
	}
	if !strings.Contains(runner.last.SQL, "GROUP BY hour, provider, model, api_key_hash") || runner.last.Params["from"] == "" || runner.last.Params["to"] == "" {
		t.Fatalf("query = %+v", runner.last)
	}
	// The 30d query must cover the comparison window too (60 days back).
	if from, _ := parseInstant(runner.last.Params["from"]); from.After(now.Add(-58 * 24 * time.Hour)) {
		t.Fatalf("from = %s does not reach the previous window", from)
	}
}

func TestSummaryProviderLabelsUnknownKeysAndErrors(t *testing.T) {
	p := newSummaryProvider(&fakeRunner{err: errors.New("boom")}, []string{"sk-client-alpha-0001"})
	if _, err := p.Summarize(context.Background(), stats.Query{Period: stats.PeriodToday}); err == nil || !strings.Contains(err.Error(), "boom") {
		t.Fatalf("error = %v", err)
	}
	if p.clientLabel("") != stats.UnattributedClient || p.clientLabel(hashAPIKey("sk-client-alpha-0001")) != "sk-…0001" || p.clientLabel("abcdef0123456789") != "key…abcdef" {
		t.Fatalf("labels: %q %q %q", p.clientLabel(""), p.clientLabel(hashAPIKey("sk-client-alpha-0001")), p.clientLabel("abcdef0123456789"))
	}
	var svc *Service
	if svc.SummaryProvider(nil) != nil {
		t.Fatal("nil service must yield a nil provider interface")
	}
}

// TestSummaryRouteFallsBackToMemory drives the stats handler end to end: the
// provider answers while ClickHouse is up and memory takes over once it is not.
func TestSummaryRouteFallsBackToMemory(t *testing.T) {
	gin.SetMode(gin.TestMode)
	now := time.Date(2026, 12, 7, 15, 30, 0, 0, time.UTC)
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"hour":` + itoa(int(now.Truncate(time.Hour).Unix())) + `,"provider":"claude","model":"m","api_key_hash":"","requests":7,"success":7,"failed_requests":0,"input_tokens":1,"output_tokens":1,"cache_read_tokens":0,"cache_write_tokens":0,"reasoning_tokens":0,"total_tokens":2}` + "\n"))
	}))
	defer fake.Close()
	client := NewClient(Settings{URL: fake.URL, Database: "db"})
	provider := newSummaryProvider(client, nil)
	provider.now = func() time.Time { return now }

	tracker := stats.NewTracker(0)
	tracker.SetClock(func() time.Time { return now })
	tracker.HandleUsage(context.Background(), usage.Record{Provider: "claude", Model: "m", RequestedAt: now})
	tracker.SetProvider(provider)
	router := gin.New()
	tracker.RegisterRoutes(router.Group("/v8/management"))
	get := func() map[string]any {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v8/management/agentic/usage/summary?period=today", nil))
		var out map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return out
	}
	out := get()
	if out["source"] != "clickhouse" || asFloat(out["totals"].(map[string]any)["requests"]) != 7 {
		t.Fatalf("clickhouse answer = %v", out)
	}
	fake.Close()
	out = get()
	if out["source"] != "memory" || asFloat(out["totals"].(map[string]any)["requests"]) != 1 {
		t.Fatalf("memory fallback = %v", out)
	}
}
