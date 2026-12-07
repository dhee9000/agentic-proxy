package quota

import (
	"context"
	"net/http"
	"testing"
	"time"

	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
)

func coolDown(t *testing.T, manager *coreauth.Manager, auth *coreauth.Auth) {
	t.Helper()
	manager.MarkResult(context.Background(), coreauth.Result{
		AuthID: auth.ID, Provider: auth.Provider, Model: "claude-fable-5-1", Success: false,
		Error: &coreauth.Error{HTTPStatus: http.StatusTooManyRequests, Message: "rate_limit_error: exceeded"},
	})
	live, _ := manager.GetByID(auth.ID)
	if len(coreauth.CooldownSnapshotForAuth(live, time.Now())) == 0 {
		t.Fatal("expected a cooldown after a 429")
	}
}

func TestPollAuthClearsCooldownWhenHeadroomReturns(t *testing.T) {
	svc, manager := newTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"five_hour":{"utilization":0,"resets_at":"2026-12-05T13:00:00Z"},"seven_day":{"utilization":12,"resets_at":"2026-12-09T22:00:00Z"}}`))
	}))
	svc.now = time.Now
	auth := &coreauth.Auth{ID: "claude-a.json", Provider: "claude", Status: coreauth.StatusActive,
		Metadata: map[string]any{"access_token": "tok", "email": "me@example.com"}}
	registerAuth(t, manager, auth)
	coolDown(t, manager, auth)
	if errPoll := svc.PollAuth(context.Background(), auth); errPoll != nil {
		t.Fatalf("poll: %v", errPoll)
	}
	live, _ := manager.GetByID(auth.ID)
	if views := coreauth.CooldownSnapshotForAuth(live, time.Now()); len(views) != 0 {
		t.Fatalf("cooldown should be cleared after a reading with headroom, got %#v", views)
	}
}

func TestPollAuthKeepsCooldownWhileExhausted(t *testing.T) {
	svc, manager := newTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"five_hour":{"utilization":100,"resets_at":"2099-01-01T00:00:00Z"},"seven_day":{"utilization":12,"resets_at":"2099-01-05T00:00:00Z"}}`))
	}))
	svc.now = time.Now
	auth := &coreauth.Auth{ID: "claude-b.json", Provider: "claude", Status: coreauth.StatusActive,
		Metadata: map[string]any{"access_token": "tok", "email": "me@example.com"}}
	registerAuth(t, manager, auth)
	coolDown(t, manager, auth)
	if errPoll := svc.PollAuth(context.Background(), auth); errPoll != nil {
		t.Fatalf("poll: %v", errPoll)
	}
	live, _ := manager.GetByID(auth.ID)
	if views := coreauth.CooldownSnapshotForAuth(live, time.Now()); len(views) == 0 {
		t.Fatal("cooldown must stay while the 5-hour window is at 100% and unreset")
	}
}

func TestWindowsShowHeadroom(t *testing.T) {
	now := time.Date(2026, 12, 7, 12, 0, 0, 0, time.UTC)
	cases := []struct {
		name string
		w    []Window
		want bool
	}{
		{"none", nil, false},
		{"all free", []Window{{UsedPercent: 10}, {UsedPercent: 50}}, true},
		{"one exhausted unreset", []Window{{UsedPercent: 100, ResetsAt: now.Add(time.Hour)}, {UsedPercent: 1}}, false},
		{"exhausted but reset passed", []Window{{UsedPercent: 100, ResetsAt: now.Add(-time.Minute)}}, true},
		{"inside headroom", []Window{{UsedPercent: 97}}, false},
	}
	for _, tc := range cases {
		if got := windowsShowHeadroom(tc.w, now, 5); got != tc.want {
			t.Errorf("%s: got %v want %v", tc.name, got, tc.want)
		}
	}
}

func TestResultHook429SchedulesVerificationPoll(t *testing.T) {
	polled := make(chan struct{}, 4)
	svc, manager := newTestService(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		polled <- struct{}{}
		_, _ = w.Write([]byte(`{"five_hour":{"utilization":0,"resets_at":"2026-12-05T13:00:00Z"},"seven_day":{"utilization":12,"resets_at":"2026-12-09T22:00:00Z"}}`))
	}))
	svc.now = time.Now
	svc.verifyAfter = 0
	auth := &coreauth.Auth{ID: "claude-c.json", Provider: "claude", Status: coreauth.StatusActive,
		Metadata: map[string]any{"access_token": "tok", "email": "me@example.com"}}
	registerAuth(t, manager, auth)
	coolDown(t, manager, auth)
	select {
	case <-polled:
	case <-time.After(5 * time.Second):
		t.Fatal("expected a verification poll after the 429")
	}
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		live, _ := manager.GetByID(auth.ID)
		if len(coreauth.CooldownSnapshotForAuth(live, time.Now())) == 0 {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("cooldown should have been cleared by the verification poll")
}
