package quota

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
)

func newTestService(t *testing.T, handler http.Handler) (*Service, *coreauth.Manager) {
	t.Helper()
	store := openTestStore(t)
	enabled := true
	cfg := &config.Config{}
	cfg.Routing.Quota = &config.AgenticQuotaConfig{Enabled: &enabled, PollInterval: "1m", PlanWeights: map[string]float64{"Max": 2}}
	svc := NewWithStore(cfg, store)
	svc.now = func() time.Time { return time.Date(2026, 12, 5, 8, 0, 0, 0, time.UTC) }
	if handler != nil {
		client, _ := testClient(t, handler)
		svc.clients[""] = client
	}
	manager := coreauth.NewManager(nil, nil, nil)
	svc.Bind(manager)
	t.Cleanup(func() { _ = svc.Close() })
	return svc, manager
}

func registerAuth(t *testing.T, manager *coreauth.Manager, auth *coreauth.Auth) {
	t.Helper()
	if _, errRegister := manager.Register(context.Background(), auth); errRegister != nil {
		t.Fatalf("register %s: %v", auth.ID, errRegister)
	}
}

func TestServicePollAuthClaudeStoresSnapshot(t *testing.T) {
	svc, manager := newTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"five_hour":{"utilization":5,"resets_at":"2026-12-05T10:00:00Z"},"seven_day":{"utilization":55,"resets_at":"2026-12-09T22:00:00Z"}}`))
	}))
	auth := &coreauth.Auth{ID: "claude-a.json", Provider: "claude", Status: coreauth.StatusActive,
		Metadata: map[string]any{"access_token": "tok", "email": "me@example.com"}, Attributes: map[string]string{"note": "t3 1"}}
	registerAuth(t, manager, auth)
	if errPoll := svc.PollAuth(context.Background(), auth); errPoll != nil {
		t.Fatalf("poll: %v", errPoll)
	}
	accounts, errList := svc.Accounts()
	if errList != nil || len(accounts) != 1 {
		t.Fatalf("accounts = %#v err=%v", accounts, errList)
	}
	snap := accounts[0]
	if snap.Email != "me@example.com" || snap.Nickname != "t3 1" || snap.Plan != "Claude Subscription" || snap.LastError != "" {
		t.Fatalf("snapshot = %#v", snap)
	}
	if w, ok := snap.Window(WindowClaudeSevenDay); !ok || w.UsedPercent != 55 || w.Source != SourcePoll {
		t.Fatalf("7d = %#v ok=%v", w, ok)
	}
	if snap.AuthIndex == "" {
		t.Fatal("auth index should be populated")
	}
}

func TestServicePollAuthRecordsUpstreamError(t *testing.T) {
	svc, manager := newTestService(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
	}))
	auth := &coreauth.Auth{ID: "codex-a.json", Provider: "codex", Status: coreauth.StatusActive, Metadata: map[string]any{"access_token": "tok"}}
	registerAuth(t, manager, auth)
	if errPoll := svc.PollAuth(context.Background(), auth); errPoll == nil {
		t.Fatal("expected poll error")
	}
	snap, found, _ := svc.Store().Snapshot("codex-a.json")
	if !found || !strings.Contains(snap.LastError, "401") || snap.LastPolledAt.IsZero() {
		t.Fatalf("snapshot = %#v found=%v", snap, found)
	}
}

func TestServiceObserveMergesHeaderWindows(t *testing.T) {
	svc, manager := newTestService(t, nil)
	auth := &coreauth.Auth{ID: "claude-a.json", Provider: "claude", Status: coreauth.StatusActive, Metadata: map[string]any{"access_token": "tok"}}
	registerAuth(t, manager, auth)
	seed := svc.baseSnapshot(auth)
	seed.Windows = []Window{{ID: "seven_day_opus", Kind: KindWeekly, Model: "opus", UsedPercent: 10, ObservedAt: svc.now().Add(-time.Hour)}}
	if errPut := svc.Store().PutSnapshot(seed); errPut != nil {
		t.Fatalf("seed: %v", errPut)
	}
	headers := http.Header{}
	headers.Set("Anthropic-Ratelimit-Unified-5h-Utilization", "0.25")
	headers.Set("Anthropic-Ratelimit-Unified-5h-Reset", "1765010000")
	svc.Observe("claude-a.json", headers, nil)
	snap, _, _ := svc.Store().Snapshot("claude-a.json")
	if len(snap.Windows) != 2 {
		t.Fatalf("windows = %#v, want merged 5h + opus", snap.Windows)
	}
	if w, ok := snap.Window(WindowClaudeFiveHour); !ok || w.UsedPercent != 25 || w.Source != SourceHeader {
		t.Fatalf("5h = %#v", w)
	}
	if _, ok := snap.Window("seven_day_opus"); !ok {
		t.Fatal("existing scoped window dropped")
	}
	svc.Observe("missing", headers, nil) // unknown auth is ignored
}

func TestServiceObserveFallsBackToSignals(t *testing.T) {
	svc, manager := newTestService(t, nil)
	auth := &coreauth.Auth{ID: "codex-a.json", Provider: "codex", Status: coreauth.StatusActive}
	registerAuth(t, manager, auth)
	svc.Observe("codex-a.json", nil, map[string]string{"X-Codex-Secondary-Used-Percent": "66", "X-Codex-Secondary-Window-Minutes": "10080"})
	snap, found, _ := svc.Store().Snapshot("codex-a.json")
	if !found {
		t.Fatal("snapshot missing")
	}
	if w, ok := snap.Window(WindowCodexSecondary); !ok || w.UsedPercent != 66 || w.Kind != KindWeekly {
		t.Fatalf("secondary = %#v ok=%v", w, ok)
	}
}

func TestServiceAccountsIncludesUnobservedAndDropsRemoved(t *testing.T) {
	svc, manager := newTestService(t, nil)
	registerAuth(t, manager, &coreauth.Auth{ID: "claude-new.json", Provider: "claude", Status: coreauth.StatusActive})
	registerAuth(t, manager, &coreauth.Auth{ID: "gemini.json", Provider: "gemini", Status: coreauth.StatusActive})
	stale := AccountSnapshot{AuthID: "gone.json", Provider: "claude", Windows: []Window{}}
	_ = svc.Store().PutSnapshot(stale)
	accounts, _ := svc.Accounts()
	if len(accounts) != 1 || accounts[0].AuthID != "claude-new.json" {
		t.Fatalf("accounts = %#v", accounts)
	}
}

func TestHandlersAccountsPoolAndT3Source(t *testing.T) {
	gin.SetMode(gin.TestMode)
	svc, manager := newTestService(t, nil)
	now := svc.now()
	auth := &coreauth.Auth{ID: "claude-a.json", Provider: "claude", Status: coreauth.StatusActive, Metadata: map[string]any{"email": "a@x.com"}}
	registerAuth(t, manager, auth)
	snap := svc.baseSnapshot(auth)
	snap.Plan = "max"
	snap.Windows = []Window{
		{ID: WindowClaudeFiveHour, Kind: KindSession, Label: "5-hour", UsedPercent: 30, ResetsAt: now.Add(time.Hour), WindowSeconds: fiveHours, ObservedAt: now},
		{ID: WindowClaudeSevenDay, Kind: KindWeekly, Label: "7-day", UsedPercent: 40, ResetsAt: now.Add(72 * time.Hour), WindowSeconds: sevenDays, ObservedAt: now},
	}
	if errPut := svc.Store().PutSnapshot(snap); errPut != nil {
		t.Fatalf("put: %v", errPut)
	}
	router := gin.New()
	svc.RegisterRoutes(router.Group("/v8/management"))

	do := func(method, target string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(method, target, nil))
		return rec
	}
	rec := do(http.MethodGet, "/v8/management/agentic/quota/accounts")
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"auth_id":"claude-a.json"`) {
		t.Fatalf("accounts: %d %s", rec.Code, rec.Body.String())
	}
	rec = do(http.MethodGet, "/v8/management/agentic/quota/pool?provider=claude&kind=weekly&step=1h&lookback=3h&accounts=1")
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"capacity":200`) || !strings.Contains(rec.Body.String(), `"remaining":120`) {
		t.Fatalf("pool: %d %s", rec.Code, rec.Body.String())
	}
	rec = do(http.MethodGet, "/v8/management/agentic/quota/pool?kind=monthly")
	if rec.Code != 400 {
		t.Fatalf("bad kind status = %d", rec.Code)
	}
	rec = do(http.MethodGet, "/v8/management/agentic/quota/t3-source?providerInstanceId=work-claude")
	body := rec.Body.String()
	if rec.Code != 200 || !strings.Contains(body, `"version":1`) || !strings.Contains(body, `"providerInstanceId":"work-claude"`) ||
		!strings.Contains(body, `"kind":"weekly"`) || !strings.Contains(body, `"usedPercent":40`) || !strings.Contains(body, `"resetsAt":"`) {
		t.Fatalf("t3-source: %d %s", rec.Code, body)
	}
	rec = do(http.MethodPost, "/v8/management/agentic/quota/refresh?auth_index=nope")
	if rec.Code != 404 {
		t.Fatalf("refresh unknown = %d", rec.Code)
	}
	_ = url.Parse
}
