package snapshot

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
)

func TestWriteReadRoundTripAndMissing(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "nested", "state.json")
	if data, err := Read(path); err != nil || data != nil {
		t.Fatalf("missing file: data=%v err=%v", data, err)
	}
	if err := Write(path, []byte(`{"a":1}`)); err != nil {
		t.Fatal(err)
	}
	if err := Write(path, []byte(`{"a":2}`)); err != nil {
		t.Fatal(err)
	}
	data, err := Read(path)
	if err != nil || string(data) != `{"a":2}` {
		t.Fatalf("read = %q err=%v", data, err)
	}
	entries, _ := os.ReadDir(filepath.Dir(path))
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".tmp") {
			t.Fatalf("temp file left behind: %s", e.Name())
		}
	}
}

func TestPathUsesAuthDir(t *testing.T) {
	if got := Path(&config.Config{}, "x.json"); got != filepath.Join("auths", "x.json") {
		t.Fatalf("default path = %s", got)
	}
	if got := Path(&config.Config{AuthDir: "/tmp/hub"}, "x.json"); got != filepath.Join("/tmp/hub", "x.json") {
		t.Fatalf("auth dir path = %s", got)
	}
}

func TestRunFlushesOnCancel(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	calls := 0
	Run(ctx, 0, func() { calls++ })
	if calls != 1 {
		t.Fatalf("flush calls = %d, want 1 on shutdown", calls)
	}
}
