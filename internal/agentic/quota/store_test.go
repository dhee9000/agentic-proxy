package quota

import (
	"path/filepath"
	"testing"
	"time"
)

func openTestStore(t *testing.T) *BoltStore {
	t.Helper()
	store, errOpen := OpenBolt(filepath.Join(t.TempDir(), "quota.db"))
	if errOpen != nil {
		t.Fatalf("open: %v", errOpen)
	}
	t.Cleanup(func() { _ = store.Close() })
	return store
}

func TestBoltStoreRoundTrip(t *testing.T) {
	store := openTestStore(t)
	base := time.Date(2026, 12, 5, 8, 0, 0, 0, time.UTC)
	for i := 0; i < 3; i++ {
		at := base.Add(time.Duration(i) * 10 * time.Minute)
		snap := AccountSnapshot{AuthID: "a", Provider: "claude", Windows: []Window{
			{ID: WindowClaudeSevenDay, Kind: KindWeekly, UsedPercent: float64(10 * (i + 1)), ResetsAt: base.Add(48 * time.Hour), ObservedAt: at},
		}}
		if errPut := store.PutSnapshot(snap); errPut != nil {
			t.Fatalf("put: %v", errPut)
		}
	}
	snap, found, errGet := store.Snapshot("a")
	if errGet != nil || !found || snap.Windows[0].UsedPercent != 30 {
		t.Fatalf("snapshot = %#v found=%v err=%v", snap, found, errGet)
	}
	samples, errSamples := store.Samples("a", WindowClaudeSevenDay, time.Time{}, time.Time{})
	if errSamples != nil || len(samples) != 3 {
		t.Fatalf("samples = %#v err=%v", samples, errSamples)
	}
	if samples[1].UsedPercent != 20 || !samples[1].At.Equal(base.Add(10*time.Minute)) || samples[1].ResetsAt.IsZero() {
		t.Fatalf("sample[1] = %#v", samples[1])
	}
	ranged, _ := store.Samples("a", WindowClaudeSevenDay, base.Add(5*time.Minute), base.Add(15*time.Minute))
	if len(ranged) != 1 || ranged[0].UsedPercent != 20 {
		t.Fatalf("ranged = %#v", ranged)
	}
	if errPrune := store.Prune(base.Add(15 * time.Minute)); errPrune != nil {
		t.Fatalf("prune: %v", errPrune)
	}
	after, _ := store.Samples("a", WindowClaudeSevenDay, time.Time{}, time.Time{})
	if len(after) != 1 || after[0].UsedPercent != 30 {
		t.Fatalf("after prune = %#v", after)
	}
	all, _ := store.Snapshots()
	if len(all) != 1 {
		t.Fatalf("snapshots = %d", len(all))
	}
	if errDelete := store.Delete("a"); errDelete != nil {
		t.Fatalf("delete: %v", errDelete)
	}
	if _, found, _ = store.Snapshot("a"); found {
		t.Fatal("snapshot survived delete")
	}
}

func TestBoltStoreSuppressesDuplicateSamples(t *testing.T) {
	store := openTestStore(t)
	base := time.Date(2026, 12, 5, 8, 0, 0, 0, time.UTC)
	for i := 0; i < 5; i++ {
		snap := AccountSnapshot{AuthID: "a", Provider: "codex", Windows: []Window{
			{ID: WindowCodexPrimary, Kind: KindSession, UsedPercent: 50, ObservedAt: base.Add(time.Duration(i) * time.Second)},
		}}
		if errPut := store.PutSnapshot(snap); errPut != nil {
			t.Fatalf("put: %v", errPut)
		}
	}
	samples, _ := store.Samples("a", WindowCodexPrimary, time.Time{}, time.Time{})
	if len(samples) != 1 {
		t.Fatalf("samples = %d, want duplicates within the gap suppressed", len(samples))
	}
	changed := AccountSnapshot{AuthID: "a", Provider: "codex", Windows: []Window{
		{ID: WindowCodexPrimary, Kind: KindSession, UsedPercent: 51, ObservedAt: base.Add(6 * time.Second)},
	}}
	_ = store.PutSnapshot(changed)
	samples, _ = store.Samples("a", WindowCodexPrimary, time.Time{}, time.Time{})
	if len(samples) != 2 {
		t.Fatalf("samples = %d, want value change recorded", len(samples))
	}
}
