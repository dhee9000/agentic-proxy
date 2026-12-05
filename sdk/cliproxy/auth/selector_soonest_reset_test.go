package auth

import (
	"context"
	"testing"
	"time"

	cliproxyexecutor "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/executor"
)

type fakeOracle map[string]ResetInfo

func (f fakeOracle) ResetInfo(authID, _ string, _ time.Time) ResetInfo { return f[authID] }

func srfAuth(id string) *Auth {
	return &Auth{ID: id, Provider: "claude", Status: StatusActive}
}

func TestRankSoonestResetOrdersByTierThenReset(t *testing.T) {
	now := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	oracle := fakeOracle{
		"late":      {Known: true, ResetAt: now.Add(5 * 24 * time.Hour), Remaining: 90},
		"soon":      {Known: true, ResetAt: now.Add(6 * time.Hour), Remaining: 60},
		"soon-low":  {Known: true, ResetAt: now.Add(6 * time.Hour), Remaining: 20},
		"exhausted": {Known: true, ResetAt: now.Add(time.Hour), Remaining: 1, Exhausted: true},
	}
	auths := []*Auth{srfAuth("unknown-b"), srfAuth("late"), srfAuth("exhausted"), srfAuth("soon"), srfAuth("unknown-a"), srfAuth("soon-low")}
	ranked := RankSoonestReset(auths, "claude-fable-5-1", now, oracle)
	got := make([]string, 0, len(ranked))
	for _, r := range ranked {
		got = append(got, r.Auth.ID)
	}
	want := []string{"soon-low", "soon", "late", "unknown-a", "unknown-b", "exhausted"}
	for i := range want {
		if i >= len(got) || got[i] != want[i] {
			t.Fatalf("order = %v, want %v", got, want)
		}
	}
}

func TestRankSoonestResetWithoutOracleFallsBackToID(t *testing.T) {
	ranked := RankSoonestReset([]*Auth{srfAuth("b"), srfAuth("a")}, "m", time.Now(), nil)
	if ranked[0].Auth.ID != "a" || ranked[0].Tier != 1 {
		t.Fatalf("ranked = %#v", ranked)
	}
}

func TestSoonestResetFirstSelectorPickUsesOracleAndSkipsUnavailable(t *testing.T) {
	now := time.Now()
	oracle := fakeOracle{
		"a": {Known: true, ResetAt: now.Add(time.Hour), Remaining: 50},
		"b": {Known: true, ResetAt: now.Add(48 * time.Hour), Remaining: 50},
	}
	cooled := srfAuth("a")
	cooled.Unavailable = true
	cooled.NextRetryAfter = now.Add(10 * time.Minute)
	selector := &SoonestResetFirstSelector{Oracle: oracle}
	picked, errPick := selector.Pick(context.Background(), "claude", "claude-fable-5-1", cliproxyexecutor.Options{}, []*Auth{cooled, srfAuth("b")})
	if errPick != nil {
		t.Fatalf("pick: %v", errPick)
	}
	if picked.ID != "b" {
		t.Fatalf("picked %s, want b because a is cooling down", picked.ID)
	}
	picked, errPick = selector.Pick(context.Background(), "claude", "claude-fable-5-1", cliproxyexecutor.Options{}, []*Auth{srfAuth("a"), srfAuth("b")})
	if errPick != nil || picked.ID != "a" {
		t.Fatalf("picked %v err=%v, want a (soonest reset)", picked, errPick)
	}
}

func TestSetResetOracleGlobal(t *testing.T) {
	SetResetOracle(fakeOracle{"x": {Known: true, Remaining: 10}})
	t.Cleanup(func() { SetResetOracle(nil) })
	if currentResetOracle(nil) == nil {
		t.Fatal("global oracle not installed")
	}
	SetResetOracle(nil)
	if currentResetOracle(nil) != nil {
		t.Fatal("global oracle not cleared")
	}
}
