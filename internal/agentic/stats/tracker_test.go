package stats

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/usage"
)

func record(model, key string, at time.Time, failed bool, input, output, cacheRead int64) usage.Record {
	return usage.Record{
		Provider: "claude", Model: model, APIKey: key, RequestedAt: at, Failed: failed,
		Detail: usage.Detail{InputTokens: input, OutputTokens: output, CacheReadTokens: cacheRead, ReasoningTokens: 5},
	}
}

func TestSummarizeTodayWithComparison(t *testing.T) {
	now := time.Date(2026, 12, 7, 15, 30, 0, 0, time.UTC)
	tr := NewTracker(0)
	tr.now = func() time.Time { return now }
	ctx := context.Background()

	tr.HandleUsage(ctx, record("claude-fable-5-1", "sk-client-alpha-0001", now.Add(-2*time.Hour), false, 100, 10, 1000))
	tr.HandleUsage(ctx, record("claude-fable-5-1", "sk-client-alpha-0001", now.Add(-1*time.Hour), true, 50, 0, 0))
	tr.HandleUsage(ctx, record("gpt-5.5", "sk-client-beta-0002", now.Add(-30*time.Minute), false, 20, 20, 0))
	// The previous equal-length window runs from yesterday 08:30 to midnight.
	tr.HandleUsage(ctx, record("gpt-5.5", "", now.Add(-24*time.Hour).Add(-time.Hour), false, 1000, 0, 0))
	tr.HandleUsage(ctx, record("gpt-5.5", "", now.Add(-24*time.Hour).Add(5*time.Hour), false, 2000, 0, 0))
	// Before that window: counted nowhere.
	tr.HandleUsage(ctx, record("gpt-5.5", "", now.Add(-24*time.Hour).Add(-8*time.Hour), false, 9999, 0, 0))

	s := tr.Summarize(Query{Period: PeriodToday})
	if s.Totals.Requests != 3 || s.Totals.Success != 2 || s.Totals.Failed != 1 {
		t.Fatalf("totals = %+v", s.Totals)
	}
	if s.Totals.TotalTokens != 100+10+1000+50+20+20 || s.Totals.CacheReadTokens != 1000 || s.Totals.ReasoningTokens != 15 {
		t.Fatalf("tokens = %+v", s.Totals)
	}
	if s.Previous.Requests != 2 || s.Previous.TotalTokens != 3000 || s.PreviousTo != s.From {
		t.Fatalf("previous = %+v", s.Previous)
	}
	if len(s.Models) != 2 || s.Models[0].Name != "claude-fable-5-1" || s.Models[1].Name != "gpt-5.5" {
		t.Fatalf("models = %+v", s.Models)
	}
	if len(s.Clients) != 2 || s.Clients[0].Name != "sk-…0001" || s.Clients[1].Name != "sk-…0002" {
		t.Fatalf("clients = %+v", s.Clients)
	}
	if s.Bucket != "hour" || len(s.Trend) != 16 {
		t.Fatalf("bucket=%s trend=%d", s.Bucket, len(s.Trend))
	}
	if s.Trend[13].Tokens["claude-fable-5-1"] != 1110 || s.Trend[15].Tokens["gpt-5.5"] != 40 {
		t.Fatalf("trend = %+v", s.Trend)
	}
	if s.Trend[13].Models["claude-fable-5-1"] != 1110 || s.Trend[13].Clients["sk-…0001"] != 1110 || s.Trend[15].Clients["sk-…0002"] != 40 {
		t.Fatalf("trend rows = %+v", s.Trend[13])
	}
	if strings.Join(s.ClientOptions, ",") != "sk-…0001,sk-…0002" {
		t.Fatalf("client options = %v", s.ClientOptions)
	}

	filtered := tr.Summarize(Query{Period: PeriodToday, Client: "sk-…0002"})
	if filtered.Totals.Requests != 1 || len(filtered.Models) != 1 || len(filtered.ClientOptions) != 2 {
		t.Fatalf("filtered = %+v", filtered)
	}
}

func TestSummarizeDailyBucketsHonourOffset(t *testing.T) {
	now := time.Date(2026, 12, 7, 1, 0, 0, 0, time.UTC) // 06:30 at +05:30
	tr := NewTracker(0)
	tr.now = func() time.Time { return now }
	ctx := context.Background()
	// 23:00 UTC Dec 6 is 04:30 Dec 7 at +05:30: must land in today's bucket.
	tr.HandleUsage(ctx, record("m", "k", now.Add(-2*time.Hour), false, 1, 1, 0))
	tr.HandleUsage(ctx, record("m", "k", now.Add(-26*time.Hour), false, 1, 1, 0))

	s := tr.Summarize(Query{Period: Period7d, OffsetMinutes: 330})
	if s.Bucket != "day" || len(s.Trend) != 7 {
		t.Fatalf("bucket=%s trend=%d", s.Bucket, len(s.Trend))
	}
	if s.Trend[6].Requests != 1 || s.Trend[5].Requests != 1 {
		t.Fatalf("trend = %+v", s.Trend)
	}
	if s.Trend[6].At != time.Date(2026, 12, 6, 18, 30, 0, 0, time.UTC) {
		t.Fatalf("day start = %s", s.Trend[6].At)
	}
}

func TestPruneDropsOldHours(t *testing.T) {
	now := time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC)
	tr := NewTracker(0)
	tr.now = func() time.Time { return now }
	tr.HandleUsage(context.Background(), record("m", "k", now.Add(-70*24*time.Hour), false, 1, 0, 0))
	tr.HandleUsage(context.Background(), record("m", "k", now, false, 1, 0, 0))
	if len(tr.hours) != 1 {
		t.Fatalf("hours = %d, want old hour pruned", len(tr.hours))
	}
}

func TestSummaryRoute(t *testing.T) {
	gin.SetMode(gin.TestMode)
	tr := NewTracker(0)
	engine := gin.New()
	tr.RegisterRoutes(engine.Group("/v8/management"))

	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v8/management/agentic/usage/summary?period=7d&offset=-300", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"bucket":"day"`) {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v8/management/agentic/usage/summary?period=1y", nil))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status=%d", rec.Code)
	}
}

func TestClientLabel(t *testing.T) {
	if ClientLabel("") != UnattributedClient || ClientLabel("short") != "s…rt" || ClientLabel("sk-abcdefghijkl") != "sk-…ijkl" {
		t.Fatalf("labels: %q %q %q", ClientLabel(""), ClientLabel("short"), ClientLabel("sk-abcdefghijkl"))
	}
}
