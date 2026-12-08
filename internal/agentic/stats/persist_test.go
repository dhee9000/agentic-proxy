package stats

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
)

func TestFlushLoadRoundTripDropsExpiredHours(t *testing.T) {
	now := time.Date(2026, 12, 7, 15, 30, 0, 0, time.UTC)
	path := filepath.Join(t.TempDir(), "agentic-stats.json")
	ctx := context.Background()

	src := NewTracker(0)
	src.now = func() time.Time { return now }
	src.SetPath(path)
	if err := src.Flush(); err != nil {
		t.Fatal(err)
	}
	if _, errStat := os.Stat(path); !os.IsNotExist(errStat) {
		t.Fatalf("clean tracker must not write a file: %v", errStat)
	}
	src.HandleUsage(ctx, record("claude-fable-5-1", "sk-client-alpha-0001", now.Add(-2*time.Hour), false, 100, 10, 1000))
	src.HandleUsage(ctx, record("claude-fable-5-1", "sk-client-alpha-0001", now.Add(-2*time.Hour), true, 50, 0, 0))
	src.HandleUsage(ctx, record("gpt-5.5", "", now.Add(-40*24*time.Hour), false, 7, 7, 0))
	if err := src.Flush(); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(path)
	if !strings.Contains(string(raw), `"version":1`) {
		t.Fatalf("snapshot is not versioned: %s", raw)
	}
	// A second flush with nothing new is a no-op.
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := src.Flush(); err != nil {
		t.Fatal(err)
	}
	if _, errStat := os.Stat(path); !os.IsNotExist(errStat) {
		t.Fatalf("flush rewrote an unchanged snapshot")
	}
	src.HandleUsage(ctx, record("gpt-5.5", "", now, false, 1, 1, 0))
	if err := src.Flush(); err != nil {
		t.Fatal(err)
	}

	// Restart the same day: everything survives.
	dst := NewTracker(0)
	dst.now = func() time.Time { return now }
	dst.SetPath(path)
	if err := dst.Load(); err != nil {
		t.Fatal(err)
	}
	if len(dst.hours) != 3 {
		t.Fatalf("hours after load = %d, want 3", len(dst.hours))
	}
	before, after := src.Summarize(Query{Period: PeriodToday}), dst.Summarize(Query{Period: PeriodToday})
	if before.Totals != after.Totals || before.Previous != after.Previous || len(after.Models) != 2 {
		t.Fatalf("summary changed across restart:\n%+v\n%+v", before.Totals, after.Totals)
	}
	if after.Totals.Requests != 3 || after.Totals.Failed != 1 || after.Totals.CacheReadTokens != 1000 {
		t.Fatalf("totals = %+v", after.Totals)
	}

	// Restart 30 days later: the 40-day-old hour is past retention and dropped.
	later := NewTracker(0)
	later.now = func() time.Time { return now.Add(30 * 24 * time.Hour) }
	later.SetPath(path)
	if err := later.Load(); err != nil {
		t.Fatal(err)
	}
	if len(later.hours) != 2 {
		t.Fatalf("hours after late load = %d, want expired hour dropped", len(later.hours))
	}
}

func TestLoadRejectsOtherVersionsAndToleratesMissingFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "agentic-stats.json")
	tr := NewTracker(0)
	tr.SetPath(path)
	if err := tr.Load(); err != nil {
		t.Fatalf("missing file: %v", err)
	}
	if err := os.WriteFile(path, []byte(`{"version":99,"hours":[]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := tr.Load(); err == nil || !strings.Contains(err.Error(), "version 99") {
		t.Fatalf("version mismatch error = %v", err)
	}
	if err := os.WriteFile(path, []byte(`{not json`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := tr.Load(); err == nil {
		t.Fatal("corrupt file must error")
	}
	if NewTracker(0).Load() != nil || NewTracker(0).Flush() != nil {
		t.Fatal("tracker without a path must be a no-op")
	}
}

func TestRunFlushesOnShutdown(t *testing.T) {
	now := time.Date(2026, 12, 7, 15, 30, 0, 0, time.UTC)
	path := filepath.Join(t.TempDir(), "agentic-stats.json")
	tr := NewTracker(0)
	tr.now = func() time.Time { return now }
	tr.SetPath(path)
	tr.HandleUsage(context.Background(), record("m", "k", now, false, 1, 0, 0))
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	tr.Run(ctx, time.Hour)
	if _, errStat := os.Stat(path); errStat != nil {
		t.Fatalf("shutdown flush did not write: %v", errStat)
	}
}

func TestFilePathNextToQuotaDB(t *testing.T) {
	if got := FilePath(&config.Config{AuthDir: "/data/auths"}); got != filepath.Join("/data/auths", FileName) {
		t.Fatalf("path = %s", got)
	}
}
