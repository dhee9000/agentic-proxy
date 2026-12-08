// Package agentic bootstraps the agentic-proxy fork extensions (quota store,
// soonest-reset-first routing, ClickHouse logging, persisted usage and session
// aggregates) on top of the upstream
// service without scattering wiring through cmd/ and sdk/.
package agentic

import (
	"context"
	"strings"
	"sync"

	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/agentic/audit"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/agentic/clickhouse"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/agentic/events"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/agentic/panel"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/agentic/pricing"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/agentic/quota"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/agentic/snapshot"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/agentic/stats"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/api"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/logging"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
	"github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/usage"
	log "github.com/sirupsen/logrus"
)

// Extensions holds every fork subsystem for one process.
type Extensions struct {
	Quota      *quota.Service
	Sessions   *audit.SessionTracker
	Stats      *stats.Tracker
	ClickHouse *clickhouse.Service
	// Events fans request lifecycle events out to the panel's Live page.
	Events *events.Broker
	// Panel holds the embedded dashboard HTML when management.embedded-panel is on.
	Panel []byte

	mu      sync.RWMutex
	manager *coreauth.Manager
}

// New prepares the extensions for cfg. Failures degrade to a disabled subsystem
// with a logged warning so the proxy still starts.
func New(cfg *config.Config) *Extensions {
	ext := &Extensions{Sessions: audit.NewSessionTracker(0), Stats: stats.NewTracker(0), Events: events.NewBroker(0, 0)}
	// Dashboard and Sessions aggregates live in memory; restore the last
	// snapshot so a restart does not zero the panel.
	ext.Stats.SetPath(stats.FilePath(cfg))
	if errLoad := ext.Stats.Load(); errLoad != nil {
		log.Warnf("agentic: usage stats snapshot ignored: %v", errLoad)
	}
	ext.Sessions.SetPath(audit.FilePath(cfg))
	if errLoad := ext.Sessions.Load(); errLoad != nil {
		log.Warnf("agentic: sessions snapshot ignored: %v", errLoad)
	}
	// Cost estimates read the list-price table plus observability.pricing overrides.
	pricing.Configure(cfg)
	if panel.Enabled(cfg) {
		ext.Panel = panel.Bytes()
		// The embedded asset replaces the GitHub download, so never auto-update it.
		cfg.RemoteManagement.DisableAutoUpdatePanel = true
		log.Infof("agentic: serving embedded management panel (%d bytes)", len(ext.Panel))
	}
	if quota.Enabled(cfg) {
		svc, errQuota := quota.New(cfg)
		if errQuota != nil {
			log.Warnf("agentic: quota store disabled: %v", errQuota)
		} else {
			ext.Quota = svc
			log.Infof("agentic: quota store at %s", quota.DBPath(cfg))
		}
	}
	ch, errCH := clickhouse.New(cfg, ext.resolveEmail)
	if errCH != nil {
		log.Warnf("agentic: clickhouse sink disabled: %v", errCH)
	} else if ch != nil {
		ext.ClickHouse = ch
		log.Infof("agentic: clickhouse sink -> %s/%s", ch.Settings().URL, ch.Settings().Database)
		// The dashboard summary prefers the durable archive and falls back to
		// the in-memory tracker when ClickHouse is unreachable.
		ext.Stats.SetProvider(ch.SummaryProvider(cfg.APIKeys))
	}
	return ext
}

// resolveEmail maps a credential ID to its email for archived rows.
func (e *Extensions) resolveEmail(authID string) string {
	e.mu.RLock()
	manager := e.manager
	e.mu.RUnlock()
	if manager == nil {
		return ""
	}
	auth, ok := manager.GetByID(authID)
	if !ok || auth == nil {
		return ""
	}
	if auth.Metadata != nil {
		if v, ok := auth.Metadata["email"].(string); ok && strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	if auth.Attributes != nil {
		return strings.TrimSpace(auth.Attributes["email"])
	}
	return ""
}

// ServerOptions returns the API server options that mount the fork routes.
func (e *Extensions) ServerOptions() []api.ServerOption {
	if e == nil {
		return nil
	}
	options := []api.ServerOption{
		api.WithManagementV8Routes(func(group *gin.RouterGroup) {
			if e.Quota != nil {
				e.Quota.RegisterRoutes(group)
				e.Quota.RegisterRoutingRoutes(group)
			}
			if e.Sessions != nil {
				e.Sessions.RegisterRoutes(group)
			}
			if e.Stats != nil {
				e.Stats.RegisterRoutes(group)
			}
			// Nil-safe: a disabled sink still serves the status route.
			e.ClickHouse.RegisterRoutes(group)
			if e.Events != nil {
				events.NewHandler(e.Events, 0).RegisterRoutes(group)
			}
			pricing.RegisterRoutes(group)
		}),
	}
	if e.ClickHouse != nil {
		options = append(options, api.WithRequestLoggerFactory(func(cfg *config.Config, configPath string) logging.RequestLogger {
			return e.ClickHouse.WrapLogger(api.DefaultRequestLoggerFactory(cfg, configPath))
		}))
	}
	if len(e.Panel) > 0 {
		options = append(options, api.WithEmbeddedManagementPanel(e.Panel))
	}
	return options
}

// Bind attaches the extensions to the built auth manager.
func (e *Extensions) Bind(manager *coreauth.Manager) {
	if e == nil {
		return
	}
	e.mu.Lock()
	e.manager = manager
	e.mu.Unlock()
	if e.Quota != nil {
		e.Quota.Bind(manager)
		// Lets the soonest-reset-first selector read window state regardless of
		// construction order (selectors are rebuilt on config reload).
		coreauth.SetResetOracle(e.Quota)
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
	if e.Sessions != nil {
		usage.RegisterNamedPlugin("agentic-sessions", e.Sessions)
		go e.Sessions.Run(ctx, snapshot.DefaultInterval)
	}
	if e.Stats != nil {
		usage.RegisterNamedPlugin("agentic-stats", e.Stats)
		go e.Stats.Run(ctx, snapshot.DefaultInterval)
	}
	if e.Events != nil {
		usage.RegisterNamedPlugin("agentic-events", events.NewPlugin(e.Events, e.resolveEmail))
	}
	if e.ClickHouse != nil {
		e.ClickHouse.Start(ctx)
		usage.RegisterNamedPlugin("agentic-clickhouse", e.ClickHouse.Joiner())
	}
}

// Close flushes the in-memory aggregates and releases resources. The flush
// loops also write on context cancellation; this covers the case where Close
// runs before they get scheduled.
func (e *Extensions) Close() {
	if e == nil {
		return
	}
	if errFlush := e.Stats.Flush(); errFlush != nil {
		log.Warnf("agentic: %v", errFlush)
	}
	if errFlush := e.Sessions.Flush(); errFlush != nil {
		log.Warnf("agentic: %v", errFlush)
	}
	if e.ClickHouse != nil {
		e.ClickHouse.Close()
	}
	if e.Quota != nil {
		coreauth.SetResetOracle(nil)
		if errClose := e.Quota.Close(); errClose != nil {
			log.Warnf("agentic: close quota store: %v", errClose)
		}
	}
}
