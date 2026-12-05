// Package panel embeds the agentic-proxy management dashboard (built from
// web/panel) so the binary serves it at /management.html without downloading
// the upstream panel from GitHub.
package panel

import (
	_ "embed"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
)

//go:embed dist/management.html
var managementHTML []byte

// Bytes returns the embedded single-file panel.
func Bytes() []byte {
	return managementHTML
}

// Enabled reports whether the embedded panel should be served for cfg.
func Enabled(cfg *config.Config) bool {
	return cfg != nil && cfg.RemoteManagement.EmbeddedPanel && !cfg.RemoteManagement.DisableControlPanel && len(managementHTML) > 0
}
