package pricing

import (
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
)

func TestLookupLongestMatchWins(t *testing.T) {
	t.Parallel()
	table := New(nil)
	tests := []struct {
		model string
		want  Price
	}{
		{"claude-opus-5-5", Price{Input: 4, Output: 20, CacheRead: 0.20, CacheWrite: 5}},
		{"claude-opus-5-5-20261001", Price{Input: 4, Output: 20, CacheRead: 0.20, CacheWrite: 5}},
		{"claude-opus-5.5", Price{Input: 4, Output: 20, CacheRead: 0.20, CacheWrite: 5}},
		{"claude-opus-5", Price{Input: 5, Output: 25, CacheRead: 0.50, CacheWrite: 6.25}},
		{"claude-opus-4-1-20250805", Price{Input: 15, Output: 75, CacheRead: 1.50, CacheWrite: 18.75}},
		{"claude-opus-9", Price{Input: 5, Output: 25, CacheRead: 0.50, CacheWrite: 6.25}}, // family fallback
		{"Claude-Sonnet-4-6", Price{Input: 3, Output: 15, CacheRead: 0.30, CacheWrite: 3.75}},
		{"claude-haiku-5-5", Price{Input: 0.10, Output: 0.50, CacheRead: 0.01, CacheWrite: 0.125}},
		{"gpt-5.4", Price{Input: 2.5, Output: 15, CacheRead: 0.25}},
		{"gpt-5.4-mini", Price{Input: 0.75, Output: 4.5, CacheRead: 0.075}},
		{"gpt-5.3-codex", Price{Input: 1.75, Output: 14, CacheRead: 0.175}},
		{"gpt-5-codex", Price{Input: 1.25, Output: 10, CacheRead: 0.125}},
		{"o4-mini", Price{Input: 1.10, Output: 4.40, CacheRead: 0.275}},
		{"gemini-2.5-pro", Price{Input: 1.25, Output: 10, CacheRead: 0.31}},
		{"gemini-3-pro-preview", Price{Input: 2, Output: 12, CacheRead: 0.20}},
		{"gemini-3.5-flash-lite", Price{Input: 0.25, Output: 1.50, CacheRead: 0.025}}, // glob
		{"gemini-3.8-flash", Price{Input: 0.50, Output: 3, CacheRead: 0.05}},          // glob
		{"kimi-k2.5", Price{Input: 0.60, Output: 3, CacheRead: 0.10}},
		{"grok-4-fast", Price{Input: 0.20, Output: 0.50, CacheRead: 0.05}},
		{"grok-4.7", Price{Input: 3, Output: 15, CacheRead: 0.75}},
		{"deepseek-v4-flash", Price{Input: 0.28, Output: 0.42, CacheRead: 0.028}},
		{"anthropic/claude-sonnet-5-5", Price{Input: 2, Output: 10, CacheRead: 0.10, CacheWrite: 2.5}},
	}
	for _, tc := range tests {
		got, ok := table.Lookup(tc.model)
		if !ok {
			t.Errorf("%s: not priced", tc.model)
			continue
		}
		if got != tc.want {
			t.Errorf("%s: got %+v want %+v", tc.model, got, tc.want)
		}
	}
	for _, unpriced := range []string{"", "grok-imagine-video", "imagen-4.0-generate-001", "muse-spark-1.3", "mystery-model"} {
		if _, ok := table.Lookup(unpriced); ok {
			t.Errorf("%q should not be priced", unpriced)
		}
	}
}

func TestCost(t *testing.T) {
	t.Parallel()
	table := New(nil)
	// 1M input, 100k output, 2M cache read, 500k cache write on Opus 5.5:
	// 4 + 2 + 0.4 + 2.5 = 8.9 USD.
	usd, priced := table.Cost("claude-opus-5-5", 1_000_000, 100_000, 2_000_000, 500_000)
	if !priced || math.Abs(usd-8.9) > 1e-9 {
		t.Fatalf("cost = %v priced=%v", usd, priced)
	}
	if usd, priced := table.Cost("unknown-model", 10, 10, 0, 0); priced || usd != 0 {
		t.Fatalf("unknown model must be unpriced, got %v %v", usd, priced)
	}
	if usd, _ := table.Cost("gemini-2.5-flash", 0, 0, 0, 1_000_000); usd != 0 {
		t.Fatalf("gemini cache write must be free, got %v", usd)
	}
}

func TestOverridesReplaceAndExtend(t *testing.T) {
	t.Parallel()
	table := New([]config.PricingConfig{
		{Model: "claude-opus-5-5", Input: 1, Output: 2},
		{Model: "my-local-model", Input: 0.1, Output: 0.2, CacheRead: 0.01},
		{Model: "   "},
	})
	if got, _ := table.Lookup("claude-opus-5-5"); got != (Price{Input: 1, Output: 2}) {
		t.Fatalf("override not applied: %+v", got)
	}
	if got, ok := table.Lookup("my-local-model-v2"); !ok || got.CacheRead != 0.01 {
		t.Fatalf("extension not applied: %+v %v", got, ok)
	}
	origins := map[string]string{}
	for _, entry := range table.Entries() {
		origins[entry.Pattern] = entry.Origin
	}
	if origins["claude-opus-5-5"] != "config" || origins["claude-opus-5"] != "default" || origins["my-local-model"] != "config" {
		t.Fatalf("origins = %v", origins)
	}
	if _, ok := origins[""]; ok {
		t.Fatal("blank override must be skipped")
	}
}

func TestBilling(t *testing.T) {
	t.Parallel()
	tests := []struct{ provider, kind, want string }{
		{"claude", "apikey", BillingMetered},
		{"claude", "oauth", BillingSubscription},
		{"codex", "", BillingSubscription},
		{"antigravity", "", BillingSubscription},
		{"gemini-cli", "", BillingSubscription},
		{"kimi", "", BillingSubscription},
		{"vertex", "", BillingMetered},
		{"xai", "", BillingMetered},
		{"openai-compatibility", "", BillingMetered},
		{"deepseek", "apikey", BillingMetered},
	}
	for _, tc := range tests {
		if got := Billing(tc.provider, tc.kind); got != tc.want {
			t.Errorf("Billing(%q,%q) = %q want %q", tc.provider, tc.kind, got, tc.want)
		}
	}
}

func TestPricingRoute(t *testing.T) {
	gin.SetMode(gin.TestMode)
	Configure(&config.Config{Pricing: []config.PricingConfig{{Model: "route-test-model", Input: 1, Output: 1}}})
	t.Cleanup(func() { Configure(nil) })
	engine := gin.New()
	RegisterRoutes(engine.Group("/v8/management"))
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v8/management/agentic/pricing", nil))
	body := rec.Body.String()
	if rec.Code != http.StatusOK || !strings.Contains(body, `"as_of":"`+AsOf+`"`) || !strings.Contains(body, `"route-test-model"`) {
		t.Fatalf("status=%d body=%s", rec.Code, body)
	}
}
