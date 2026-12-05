package quota

import (
	"testing"
	"time"
)

func TestResetInfoFromSnapshotUsesWeeklyAndScopedWindows(t *testing.T) {
	now := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	snap := AccountSnapshot{Windows: []Window{
		{ID: WindowClaudeFiveHour, Kind: KindSession, UsedPercent: 30, ResetsAt: now.Add(time.Hour), WindowSeconds: fiveHours},
		{ID: WindowClaudeSevenDay, Kind: KindWeekly, UsedPercent: 60, ResetsAt: now.Add(3 * 24 * time.Hour), WindowSeconds: sevenDays},
		{ID: "seven_day_opus", Kind: KindWeekly, Model: "opus", UsedPercent: 97, ResetsAt: now.Add(3 * 24 * time.Hour), WindowSeconds: sevenDays},
	}}
	info := ResetInfoFromSnapshot(snap, "claude-sonnet-5-5", now, 5)
	if !info.Known || info.WindowID != WindowClaudeSevenDay || !info.ResetAt.Equal(now.Add(3*24*time.Hour)) {
		t.Fatalf("info = %#v", info)
	}
	if info.Remaining != 40 || info.Exhausted {
		t.Fatalf("sonnet should ignore the opus bucket: %#v", info)
	}
	opus := ResetInfoFromSnapshot(snap, "claude-opus-5-5", now, 5)
	if opus.Remaining != 3 || !opus.Exhausted {
		t.Fatalf("opus should be exhausted via the scoped bucket: %#v", opus)
	}
}

func TestResetInfoFromSnapshotAdvancesStaleReset(t *testing.T) {
	now := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	snap := AccountSnapshot{Windows: []Window{
		{ID: WindowCodexSecondary, Kind: KindWeekly, UsedPercent: 10, ResetsAt: now.Add(-2 * time.Hour), WindowSeconds: sevenDays},
	}}
	info := ResetInfoFromSnapshot(snap, "gpt-5.2", now, 5)
	if !info.ResetAt.Equal(now.Add(-2*time.Hour + 7*24*time.Hour)) {
		t.Fatalf("reset = %v, want advanced one week", info.ResetAt)
	}
}

func TestResetInfoFromSnapshotUnknownWithoutWindows(t *testing.T) {
	if info := ResetInfoFromSnapshot(AccountSnapshot{}, "m", time.Now(), 5); info.Known {
		t.Fatalf("expected unknown, got %#v", info)
	}
}

func TestServiceResetInfoReadsStore(t *testing.T) {
	svc, _ := newTestService(t, nil)
	now := svc.now()
	_ = svc.Store().PutSnapshot(AccountSnapshot{AuthID: "a", Provider: "claude", Windows: []Window{
		{ID: WindowClaudeSevenDay, Kind: KindWeekly, UsedPercent: 50, ResetsAt: now.Add(time.Hour), WindowSeconds: sevenDays, ObservedAt: now},
	}})
	info := svc.ResetInfo("a", "claude-fable-5-1", now)
	if !info.Known || info.Remaining != 50 || info.Exhausted {
		t.Fatalf("info = %#v", info)
	}
	if missing := svc.ResetInfo("missing", "m", now); missing.Known {
		t.Fatalf("missing should be unknown: %#v", missing)
	}
}
