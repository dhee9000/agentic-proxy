package quota

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

// rewriteTransport sends every request to the test server regardless of host.
type rewriteTransport struct {
	target *url.URL
	seen   []*http.Request
}

func (r *rewriteTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	clone := req.Clone(req.Context())
	clone.URL.Scheme = r.target.Scheme
	clone.URL.Host = r.target.Host
	r.seen = append(r.seen, clone)
	return http.DefaultTransport.RoundTrip(clone)
}

func testClient(t *testing.T, handler http.Handler) (*http.Client, *rewriteTransport) {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	target, _ := url.Parse(server.URL)
	rt := &rewriteTransport{target: target}
	return &http.Client{Transport: rt}, rt
}

func TestFetchClaudeParsesWindows(t *testing.T) {
	client, rt := testClient(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tok" || r.Header.Get("Anthropic-Beta") != claudeBetaHeader {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"five_hour":{"utilization":12.5,"resets_at":"2026-12-05T10:00:00Z"},
			"seven_day":{"utilization":60,"resets_at":"2026-12-09T22:00:00Z"},
			"limits":[{"kind":"weekly_scoped","percent":33,"resets_at":"2026-12-09T22:00:00Z","scope":{"model":{"display_name":"Claude Opus 5.5"}}},
			          {"kind":"other","percent":1}]}`))
	}))
	f := &UsageFetcher{Client: client}
	now := time.Date(2026, 12, 5, 8, 0, 0, 0, time.UTC)
	res, errFetch := f.FetchClaude(context.Background(), "tok", now)
	if errFetch != nil {
		t.Fatalf("fetch: %v", errFetch)
	}
	if len(rt.seen) != 1 || !strings.HasSuffix(rt.seen[0].URL.Path, "/api/oauth/usage") {
		t.Fatalf("unexpected requests: %v", rt.seen)
	}
	if len(res.Windows) != 3 {
		t.Fatalf("windows = %#v", res.Windows)
	}
	if res.Windows[0].ID != WindowClaudeFiveHour || res.Windows[0].UsedPercent != 12.5 || res.Windows[0].ResetsAt.Hour() != 10 {
		t.Fatalf("5h = %#v", res.Windows[0])
	}
	if res.Windows[2].ID != "seven_day_opus" || res.Windows[2].UsedPercent != 33 || res.Windows[2].Source != SourcePoll {
		t.Fatalf("scoped = %#v", res.Windows[2])
	}
}

func TestFetchClaudeUpstreamError(t *testing.T) {
	client, _ := testClient(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"error":"token_invalidated"}`))
	}))
	_, errFetch := (&UsageFetcher{Client: client}).FetchClaude(context.Background(), "tok", time.Now())
	var upstream *UpstreamError
	if errFetch == nil || !asUpstream(errFetch, &upstream) || upstream.Status != 401 {
		t.Fatalf("err = %v, want UpstreamError 401", errFetch)
	}
}

func asUpstream(err error, target **UpstreamError) bool {
	u, ok := err.(*UpstreamError)
	if ok {
		*target = u
	}
	return ok
}

func TestFetchCodexParsesWindowsAndCredits(t *testing.T) {
	client, rt := testClient(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/wham/usage"):
			if r.Header.Get("Chatgpt-Account-Id") != "acct" {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			_, _ = w.Write([]byte(`{"plan_type":"pro","rate_limit":{"primary_window":{"used_percent":25,"reset_at":1765010000,"limit_window_seconds":18000},
				"secondary_window":{"used_percent":70,"reset_at":1765500000,"limit_window_seconds":604800}},"credits":{"balance":22363,"has_credits":true}}`))
		case strings.HasSuffix(r.URL.Path, "/rate-limit-reset-credits"):
			_, _ = w.Write([]byte(`{"credits":[{"id":"c1","status":"available","reset_type":"codex_rate_limits","expires_at":"2027-01-01T00:00:00Z"},
				{"id":"c0","status":"redeemed","reset_type":"codex_rate_limits","expires_at":"2027-01-01T00:00:00Z"},
				{"id":"c2","status":"available","reset_type":"codex_rate_limits","expires_at":"2026-12-20T00:00:00Z"}]}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	now := time.Date(2026, 12, 5, 8, 0, 0, 0, time.UTC)
	res, errFetch := (&UsageFetcher{Client: client}).FetchCodex(context.Background(), "tok", "acct", now)
	if errFetch != nil {
		t.Fatalf("fetch: %v", errFetch)
	}
	if len(rt.seen) != 2 {
		t.Fatalf("requests = %d, want usage + credits", len(rt.seen))
	}
	if res.Plan != "pro" || len(res.Windows) != 2 {
		t.Fatalf("result = %#v", res)
	}
	if res.Windows[0].Kind != KindSession || res.Windows[1].Kind != KindWeekly || res.Windows[1].UsedPercent != 70 {
		t.Fatalf("windows = %#v", res.Windows)
	}
	if res.Credits == nil || res.Credits.Available != 2 || res.Credits.NextCreditID != "c2" || res.Credits.Balance != "22363" {
		t.Fatalf("credits = %#v", res.Credits)
	}
}

func TestParseCodexUsageFreePlanDefaults(t *testing.T) {
	windows := ParseCodexUsage(codexUsagePayload{PlanType: "free", RateLimit: &struct {
		Primary   *codexUsageWindow `json:"primary_window"`
		Secondary *codexUsageWindow `json:"secondary_window"`
	}{Primary: &codexUsageWindow{UsedPercent: 10}, Secondary: &codexUsageWindow{UsedPercent: 20}}}, time.Now())
	if len(windows) != 2 || windows[0].Kind != KindMonthly || windows[1].Kind != KindWeekly {
		t.Fatalf("windows = %#v", windows)
	}
}

func TestModelSlug(t *testing.T) {
	cases := map[string]string{"Claude Opus 5.5": "opus", "Fable 5.1": "fable", "Some Thing": "some_thing"}
	for in, want := range cases {
		if got := modelSlug(in); got != want {
			t.Fatalf("modelSlug(%q) = %q, want %q", in, got, want)
		}
	}
}
