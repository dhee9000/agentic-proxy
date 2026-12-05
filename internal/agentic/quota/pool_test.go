package quota

import (
	"testing"
	"time"
)

func TestBuildPoolRecordedProjectedAndKPIs(t *testing.T) {
	now := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	resetA := now.Add(2 * time.Hour)
	resetB := now.Add(5 * 24 * time.Hour)
	snaps := []AccountSnapshot{
		{AuthID: "a", Provider: "claude", Plan: "max", Windows: []Window{
			{ID: WindowClaudeSevenDay, Kind: KindWeekly, UsedPercent: 90, ResetsAt: resetA, WindowSeconds: sevenDays, ObservedAt: now},
		}},
		{AuthID: "b", Provider: "claude", Windows: []Window{
			{ID: WindowClaudeSevenDay, Kind: KindWeekly, UsedPercent: 20, ResetsAt: resetB, WindowSeconds: sevenDays, ObservedAt: now},
		}},
		{AuthID: "c", Provider: "claude", Disabled: true, Windows: []Window{
			{ID: WindowClaudeSevenDay, Kind: KindWeekly, UsedPercent: 0, ObservedAt: now},
		}},
		{AuthID: "d", Provider: "codex", Windows: []Window{
			{ID: WindowCodexSecondary, Kind: KindWeekly, UsedPercent: 0, ObservedAt: now},
		}},
	}
	samples := func(authID, windowID string, from, to time.Time) ([]Sample, error) {
		switch authID {
		case "a":
			// 60 -> 75 -> 90 over the last 3h: burn 10%/h. A refill at -4h (95 -> 60).
			return []Sample{
				{At: now.Add(-5 * time.Hour), UsedPercent: 95},
				{At: now.Add(-4 * time.Hour), UsedPercent: 60},
				{At: now.Add(-3 * time.Hour), UsedPercent: 60},
				{At: now.Add(-90 * time.Minute), UsedPercent: 75},
				{At: now, UsedPercent: 90},
			}, nil
		case "b":
			return []Sample{{At: now.Add(-3 * time.Hour), UsedPercent: 20}, {At: now, UsedPercent: 20}}, nil
		}
		return nil, nil
	}
	result, errPool := BuildPool(snaps, samples, PoolOptions{
		Provider: "claude", Now: now, From: now.Add(-6 * time.Hour), To: now.Add(24 * time.Hour),
		Step: time.Hour, Lookback: 3 * time.Hour, PlanWeights: map[string]float64{"max": 2}, IncludeAccounts: true,
	})
	if errPool != nil {
		t.Fatalf("pool: %v", errPool)
	}
	if result.Accounts != 2 || result.Capacity != 300 {
		t.Fatalf("accounts=%d capacity=%v", result.Accounts, result.Capacity)
	}
	// remaining = a: 10*2 + b: 80 = 100
	if result.Remaining != 100 {
		t.Fatalf("remaining = %v, want 100", result.Remaining)
	}
	if result.KPIs.BurnPerHour != 20 {
		t.Fatalf("burn = %v, want 20 (10%%/h * weight 2)", result.KPIs.BurnPerHour)
	}
	if len(result.Recorded) != 7 {
		t.Fatalf("recorded points = %d, want 7 (hourly from -6h to now)", len(result.Recorded))
	}
	// At -5h: a used 95 -> remaining 5*2=10; b carried back 80 -> 90.
	if result.Recorded[1].Remaining != 90 {
		t.Fatalf("recorded[-5h] = %v, want 90", result.Recorded[1].Remaining)
	}
	var recordedRefill, projectedRefill *Refill
	for i := range result.Refills {
		r := &result.Refills[i]
		if !r.Projected && r.AuthID == "a" {
			recordedRefill = r
		}
		if r.Projected && r.AuthID == "a" && recordedRefill != nil && projectedRefill == nil {
			projectedRefill = r
		}
	}
	if recordedRefill == nil || recordedRefill.Amount != 70 || !recordedRefill.At.Equal(now.Add(-4*time.Hour)) {
		t.Fatalf("recorded refill = %#v", recordedRefill)
	}
	if projectedRefill == nil || !projectedRefill.At.Equal(resetA) {
		t.Fatalf("projected refill = %#v", projectedRefill)
	}
	if result.KPIs.NextResetAt == nil || !result.KPIs.NextResetAt.Equal(resetA) || result.KPIs.NextResetID != "a" {
		t.Fatalf("next reset = %#v", result.KPIs)
	}
	// a has 10% left at 10%/h: empty in 1h, before its 2h reset.
	if result.KPIs.FirstEmptyAt == nil || result.KPIs.FirstEmptyID != "a" || !result.KPIs.FirstEmptyAt.Equal(now.Add(time.Hour)) {
		t.Fatalf("first empty = %v %s", result.KPIs.FirstEmptyAt, result.KPIs.FirstEmptyID)
	}
	if result.KPIs.PoolEmptyAt != nil {
		t.Fatalf("pool should not empty while b has no burn, got %v", result.KPIs.PoolEmptyAt)
	}
	if len(result.Projected) == 0 || !result.Projected[0].At.Equal(now) || result.Projected[0].Remaining != 100 {
		t.Fatalf("projected head = %#v", result.Projected[:1])
	}
	// After the reset at +2h, a is back near 100*2 and drains 20/h in pool terms.
	var at3h *Point
	for i := range result.Projected {
		if result.Projected[i].At.Equal(now.Add(3 * time.Hour)) {
			at3h = &result.Projected[i]
		}
	}
	if at3h == nil || at3h.Remaining != 260 {
		t.Fatalf("projected[+3h] = %#v, want 260 (a refilled to 100 then 1h of burn, weight 2, plus b 80)", at3h)
	}
	if len(result.Series) != 2 || result.Series[0].Weight != 2 || result.Series[0].EmptyAt == nil {
		t.Fatalf("series = %#v", result.Series)
	}
}

func TestBuildPoolSessionKindAndNoSamples(t *testing.T) {
	now := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	snaps := []AccountSnapshot{{AuthID: "x", Provider: "codex", Windows: []Window{
		{ID: WindowCodexPrimary, Kind: KindSession, UsedPercent: 40, ObservedAt: now.Add(-time.Minute)},
		{ID: WindowCodexSecondary, Kind: KindWeekly, UsedPercent: 10, ObservedAt: now.Add(-time.Minute)},
	}}}
	result, errPool := BuildPool(snaps, nil, PoolOptions{Provider: "codex", Kind: KindSession, Now: now})
	if errPool != nil {
		t.Fatalf("pool: %v", errPool)
	}
	if result.Remaining != 60 || result.Capacity != 100 || result.KPIs.BurnPerHour != 0 {
		t.Fatalf("result = %#v", result)
	}
	if result.KPIs.NextResetAt != nil || result.KPIs.PoolEmptyAt != nil {
		t.Fatalf("unexpected kpis %#v", result.KPIs)
	}
}

func TestBuildPoolEmptyProviderHasNoKPIs(t *testing.T) {
	result, errPool := BuildPool(nil, nil, PoolOptions{Provider: "claude"})
	if errPool != nil || result.Capacity != 0 || result.KPIs.PoolEmptyAt != nil || len(result.Projected) != 1 {
		t.Fatalf("result = %#v err=%v", result, errPool)
	}
}

func TestGoverningWindowFallsBackToKind(t *testing.T) {
	snap := AccountSnapshot{Windows: []Window{{ID: "custom", Kind: KindWeekly}, {ID: "seven_day_opus", Kind: KindWeekly, Model: "opus"}}}
	w, ok := GoverningWindow(snap, KindWeekly)
	if !ok || w.ID != "custom" {
		t.Fatalf("governing = %#v ok=%v", w, ok)
	}
	if _, ok := GoverningWindow(snap, KindSession); ok {
		t.Fatal("expected no session window")
	}
}
