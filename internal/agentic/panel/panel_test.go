package panel

import (
	"strings"
	"testing"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
)

func TestEmbeddedPanelPresent(t *testing.T) {
	data := Bytes()
	if len(data) == 0 {
		t.Fatal("embedded panel missing")
	}
	head := strings.ToLower(string(data[:min(200, len(data))]))
	if !strings.Contains(head, "<!doctype html") {
		t.Fatalf("embedded panel is not html: %q", head)
	}
	cfg := &config.Config{}
	if Enabled(cfg) {
		t.Fatal("panel should be off by default")
	}
	cfg.RemoteManagement.EmbeddedPanel = true
	if !Enabled(cfg) {
		t.Fatal("panel should be on when configured")
	}
	cfg.RemoteManagement.DisableControlPanel = true
	if Enabled(cfg) {
		t.Fatal("disable-control-panel must win")
	}
}
