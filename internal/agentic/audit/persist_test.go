package audit

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/usage"
)

func TestFlushLoadKeepsOrderAndBound(t *testing.T) {
	base := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	path := filepath.Join(t.TempDir(), FileName)
	rec := func(session, auth string, at time.Time) usage.Record {
		return usage.Record{Provider: "claude", Model: "claude-fable-5-1", SessionID: session, AuthID: auth, RequestedAt: at,
			Detail: usage.Detail{InputTokens: 100, CacheReadTokens: 900}}
	}
	src := NewSessionTracker(10)
	src.now = func() time.Time { return base }
	src.SetPath(path)
	if err := src.Flush(); err != nil {
		t.Fatal(err)
	}
	if _, errStat := os.Stat(path); !os.IsNotExist(errStat) {
		t.Fatal("clean tracker must not write a file")
	}
	ctx := context.Background()
	src.HandleUsage(ctx, rec("s1", "a", base))
	src.HandleUsage(ctx, rec("s2", "a", base.Add(time.Minute)))
	src.HandleUsage(ctx, rec("s1", "b", base.Add(2*time.Minute)))
	src.HandleUsage(ctx, rec("s3", "a", base.Add(3*time.Minute)))
	if err := src.Flush(); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(path)
	if !strings.Contains(string(raw), `"version":1`) {
		t.Fatalf("snapshot is not versioned: %s", raw)
	}

	dst := NewSessionTracker(10)
	dst.SetPath(path)
	if err := dst.Load(); err != nil {
		t.Fatal(err)
	}
	got := dst.Sessions()
	if len(got) != 3 || got[0].SessionID != "s3" || got[1].SessionID != "s1" || got[2].SessionID != "s2" {
		t.Fatalf("order after load = %+v", got)
	}
	if got[1].Requests != 2 || got[1].AuthSwitches != 1 || got[1].AuthID != "b" || !got[1].LastSeen.Equal(base.Add(2*time.Minute)) {
		t.Fatalf("s1 after load = %+v", got[1])
	}
	// Activity after a restart keeps aggregating into the restored session.
	dst.HandleUsage(ctx, rec("s2", "a", base.Add(4*time.Minute)))
	got = dst.Sessions()
	if got[0].SessionID != "s2" || got[0].Requests != 2 || len(dst.sessions) != 3 {
		t.Fatalf("after restore+usage = %+v", got)
	}

	// A smaller bound on restart keeps only the most recent sessions.
	small := NewSessionTracker(2)
	small.SetPath(path)
	if err := small.Load(); err != nil {
		t.Fatal(err)
	}
	if s := small.Sessions(); len(s) != 2 || s[0].SessionID != "s3" || s[1].SessionID != "s1" {
		t.Fatalf("bounded load = %+v", s)
	}
}

func TestLoadRejectsOtherVersions(t *testing.T) {
	path := filepath.Join(t.TempDir(), FileName)
	tr := NewSessionTracker(0)
	tr.SetPath(path)
	if err := tr.Load(); err != nil {
		t.Fatalf("missing file: %v", err)
	}
	if err := os.WriteFile(path, []byte(`{"version":2,"entries":[]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := tr.Load(); err == nil || !strings.Contains(err.Error(), "version 2") {
		t.Fatalf("version mismatch error = %v", err)
	}
	if NewSessionTracker(0).Load() != nil || NewSessionTracker(0).Flush() != nil {
		t.Fatal("tracker without a path must be a no-op")
	}
}

func TestRunFlushesOnShutdown(t *testing.T) {
	path := filepath.Join(t.TempDir(), FileName)
	tr := NewSessionTracker(0)
	tr.SetPath(path)
	tr.HandleUsage(context.Background(), usage.Record{Provider: "claude", SessionID: "s", AuthID: "a"})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	tr.Run(ctx, time.Hour)
	if _, errStat := os.Stat(path); errStat != nil {
		t.Fatalf("shutdown flush did not write: %v", errStat)
	}
}
