// Package agentic bootstraps the agentic-proxy fork extensions (quota store,
// soonest-reset-first routing, ClickHouse logging) on top of the upstream
// service without scattering wiring through cmd/ and sdk/.
package agentic

import (
	"context"

	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/agentic/quota"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/api"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
	log "github.com/sirupsen/logrus"
)

// Extensions holds every fork subsystem for one process.
type Extensions struct {
	Quota *quota.Service
}

// New prepares the extensions for cfg. Failures degrade to a disabled subsystem
// with a logged warning so the proxy still starts.
func New(cfg *config.Config) *Extensions {
	ext := &Extensions{}
	if quota.Enabled(cfg) {
		svc, errQuota := quota.New(cfg)
		if errQuota != nil {
			log.Warnf("agentic: quota store disabled: %v", errQuota)
		} else {
			ext.Quota = svc
			log.Infof("agentic: quota store at %s", quota.DBPath(cfg))
		}
	}
	return ext
}

// ServerOptions returns the API server options that mount the fork routes.
func (e *Extensions) ServerOptions() []api.ServerOption {
	if e == nil {
		return nil
	}
	return []api.ServerOption{
		api.WithManagementV8Routes(func(group *gin.RouterGroup) {
			if e.Quota != nil {
				e.Quota.RegisterRoutes(group)
			}
		}),
	}
}

// Bind attaches the extensions to the built auth manager.
func (e *Extensions) Bind(manager *coreauth.Manager) {
	if e == nil {
		return
	}
	if e.Quota != nil {
		e.Quota.Bind(manager)
	}
}

// Start launches background loops; they stop when ctx is cancelled.
func (e *Extensions) Start(ctx context.Context) {
	if e == nil {
		return
	}
	if e.Quota != nil {
		e.Quota.Start(ctx)
	}
}

// Close releases resources.
func (e *Extensions) Close() {
	if e == nil {
		return
	}
	if e.Quota != nil {
		if errClose := e.Quota.Close(); errClose != nil {
			log.Warnf("agentic: close quota store: %v", errClose)
		}
	}
}
