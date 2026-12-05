package auth

import (
	"context"
	"net/http"
	"testing"
	"time"

	cliproxyexecutor "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/executor"
)

// Pins the agentic-proxy contract: with session affinity wrapping
// soonest-reset-first, an established session stays on its credential even
// when the drain order changes, while a new session follows the drain order.
func TestSessionAffinityOverSoonestResetFirstKeepsThreadPinned(t *testing.T) {
	now := time.Now()
	oracle := fakeOracle{
		"a": {Known: true, ResetAt: now.Add(time.Hour), Remaining: 50},
		"b": {Known: true, ResetAt: now.Add(48 * time.Hour), Remaining: 50},
	}
	selector := NewSessionAffinitySelectorWithConfig(SessionAffinityConfig{
		Fallback: &SoonestResetFirstSelector{Oracle: oracle},
		TTL:      time.Hour,
	})
	t.Cleanup(selector.Stop)
	auths := []*Auth{srfAuth("a"), srfAuth("b")}
	opts := func(session string) cliproxyexecutor.Options {
		return cliproxyexecutor.Options{Headers: http.Header{"Session-Id": []string{session}}}
	}

	first, errPick := selector.Pick(context.Background(), "claude", "claude-fable-5-1", opts("thread-1"), auths)
	if errPick != nil || first.ID != "a" {
		t.Fatalf("first pick = %v err=%v, want a (soonest reset)", first, errPick)
	}
	selector.OnResult(Result{AuthID: "a", Provider: "claude", Model: "claude-fable-5-1", Success: true, Options: opts("thread-1")})

	// Drain order flips: b now resets sooner. The existing thread must stay on a.
	oracle["a"] = ResetInfo{Known: true, ResetAt: now.Add(72 * time.Hour), Remaining: 50}
	oracle["b"] = ResetInfo{Known: true, ResetAt: now.Add(time.Hour), Remaining: 50}
	again, errPick := selector.Pick(context.Background(), "claude", "claude-fable-5-1", opts("thread-1"), auths)
	if errPick != nil || again.ID != "a" {
		t.Fatalf("second pick = %v err=%v, want a (pinned)", again, errPick)
	}

	fresh, errPick := selector.Pick(context.Background(), "claude", "claude-fable-5-1", opts("thread-2"), auths)
	if errPick != nil || fresh.ID != "b" {
		t.Fatalf("new session pick = %v err=%v, want b (new drain order)", fresh, errPick)
	}
}
