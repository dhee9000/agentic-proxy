package events

import (
	"io"
	"net/http"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/gin-gonic/gin"
	log "github.com/sirupsen/logrus"
)

// DefaultHeartbeat is the SSE comment interval that keeps idle connections open.
const DefaultHeartbeat = 15 * time.Second

// Handler serves the broker as a Server-Sent Events stream.
type Handler struct {
	broker    *Broker
	heartbeat time.Duration
}

// NewHandler builds the SSE handler; heartbeat <= 0 selects the default.
func NewHandler(broker *Broker, heartbeat time.Duration) *Handler {
	if heartbeat <= 0 {
		heartbeat = DefaultHeartbeat
	}
	return &Handler{broker: broker, heartbeat: heartbeat}
}

// RegisterRoutes mounts GET /agentic/events under the management group.
// The browser cannot set headers on EventSource, so the panel reads the
// stream with fetch and the usual Authorization header; management auth
// therefore applies unchanged.
func (h *Handler) RegisterRoutes(group *gin.RouterGroup) {
	group.GET("/agentic/events", h.handleStream)
}

func (h *Handler) handleStream(c *gin.Context) {
	if h == nil || h.broker == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "events unavailable"})
		return
	}
	flusher, ok := c.Writer.(http.Flusher)
	if !ok {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "streaming unsupported"})
		return
	}
	header := c.Writer.Header()
	header.Set("Content-Type", "text/event-stream")
	header.Set("Cache-Control", "no-cache")
	header.Set("Connection", "keep-alive")
	header.Set("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)
	// Opening comment so clients observe the stream immediately.
	if _, errWrite := io.WriteString(c.Writer, ": connected\n\n"); errWrite != nil {
		return
	}
	flusher.Flush()

	ctx := c.Request.Context()
	events, cancel := h.broker.Subscribe(ctx)
	defer cancel()
	ticker := time.NewTicker(h.heartbeat)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if _, errWrite := io.WriteString(c.Writer, ": ping\n\n"); errWrite != nil {
				return
			}
			flusher.Flush()
		case e, open := <-events:
			if !open {
				return
			}
			payload, errMarshal := json.Marshal(e)
			if errMarshal != nil {
				log.Warnf("agentic events: marshal: %v", errMarshal)
				continue
			}
			if _, errWrite := io.WriteString(c.Writer, "event: "+e.Type+"\ndata: "+string(payload)+"\n\n"); errWrite != nil {
				return
			}
			flusher.Flush()
		}
	}
}
