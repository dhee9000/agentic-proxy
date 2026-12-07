package clickhouse

import (
	"context"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/logging"
	log "github.com/sirupsen/logrus"
)

// Service owns the client, sink, joiner, and logger adapter for one process.
type Service struct {
	settings  Settings
	client    *Client
	sink      *Sink
	joiner    *Joiner
	logger    *RequestLogger
	composite *Composite
}

// New prepares the service; it does not touch the network until Start.
func New(cfg *config.Config, resolveEmail func(string) string) (*Service, error) {
	settings := Resolve(cfg)
	if !settings.Enabled {
		return nil, nil
	}
	spool, errSpool := NewSpool(settings.SpoolDir, settings.SpoolMaxBytes)
	if errSpool != nil {
		return nil, errSpool
	}
	client := NewClient(settings)
	sink := NewSink(settings, client, spool)
	joiner := NewJoiner(sink.Enqueue, resolveEmail)
	return &Service{settings: settings, client: client, sink: sink, joiner: joiner, logger: NewRequestLogger(settings, joiner)}, nil
}

// Settings returns the resolved settings.
func (s *Service) Settings() Settings { return s.settings }

// Joiner exposes the usage plugin.
func (s *Service) Joiner() *Joiner { return s.joiner }

// WrapLogger builds the composite request logger for api.WithRequestLoggerFactory.
func (s *Service) WrapLogger(file logging.RequestLogger) logging.RequestLogger {
	s.composite = NewComposite(file, s.logger)
	return s.composite
}

// Start bootstraps the schema (retrying in the background if ClickHouse is
// down) and runs the sink and joiner loops.
func (s *Service) Start(ctx context.Context) {
	go func() {
		backoff := 5 * time.Second
		for {
			schemaCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
			errSchema := EnsureSchema(schemaCtx, s.client, s.settings)
			cancel()
			if errSchema == nil {
				log.Infof("agentic clickhouse: schema ready at %s/%s", s.settings.URL, s.settings.Database)
				s.sink.ReplaySpool(ctx)
				return
			}
			log.Warnf("agentic clickhouse: schema bootstrap failed (will retry in %s): %v", backoff, errSchema)
			select {
			case <-ctx.Done():
				return
			case <-time.After(backoff):
			}
			if backoff < 2*time.Minute {
				backoff *= 2
			}
		}
	}()
	s.sink.Start(ctx)
	go s.joiner.Run(ctx)
}

// Close flushes and stops the sink.
func (s *Service) Close() {
	if s == nil {
		return
	}
	s.joiner.Sweep()
	s.sink.Close()
}

// RegisterRoutes mounts GET /agentic/clickhouse/status, POST /agentic/clickhouse/replay,
// and GET /agentic/clickhouse/query/:name. On a nil receiver (sink disabled) the
// status and query routes still answer {"enabled": false} so the panel can
// render a disabled state instead of a 404.
func (s *Service) RegisterRoutes(group *gin.RouterGroup) {
	s.RegisterQueryRoutes(group)
	if s == nil {
		group.GET("/agentic/clickhouse/status", func(c *gin.Context) {
			c.JSON(http.StatusOK, gin.H{"enabled": false})
		})
		return
	}
	group.GET("/agentic/clickhouse/status", func(c *gin.Context) {
		pendingRows, pendingUsage := s.joiner.Pending()
		c.JSON(http.StatusOK, gin.H{
			"enabled": true, "url": s.settings.URL, "database": s.settings.Database, "bodies": s.settings.Bodies,
			"sink": s.sink.Stats(), "pending_rows": pendingRows, "pending_usage": pendingUsage,
			"throughput": s.sink.Throughput(60),
		})
	})
	group.POST("/agentic/clickhouse/replay", func(c *gin.Context) {
		s.sink.ReplaySpool(c.Request.Context())
		c.JSON(http.StatusOK, gin.H{"status": "ok", "sink": s.sink.Stats()})
	})
}
