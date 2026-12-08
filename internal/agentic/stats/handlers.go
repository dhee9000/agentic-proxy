package stats

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
)

// RegisterRoutes mounts GET /agentic/usage/summary under the management group.
//
//	GET /agentic/usage/summary?period=today|24h|7d|30d&offset=<minutes east of UTC>&client=<masked label>
func (t *Tracker) RegisterRoutes(group *gin.RouterGroup) {
	group.GET("/agentic/usage/summary", t.handleSummary)
}

func (t *Tracker) handleSummary(c *gin.Context) {
	if t == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "usage stats unavailable"})
		return
	}
	period := Period(strings.ToLower(strings.TrimSpace(c.DefaultQuery("period", string(PeriodToday)))))
	switch period {
	case PeriodToday, Period24h, Period7d, Period30d:
	default:
		c.JSON(http.StatusBadRequest, gin.H{"error": "period must be today, 24h, 7d or 30d"})
		return
	}
	offset := 0
	if raw := strings.TrimSpace(c.Query("offset")); raw != "" {
		parsed, errParse := strconv.Atoi(raw)
		if errParse != nil || parsed < -14*60 || parsed > 14*60 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "offset must be minutes within ±840"})
			return
		}
		offset = parsed
	}
	c.JSON(http.StatusOK, t.SummarizeWithFallback(c.Request.Context(), Query{
		Period:        period,
		OffsetMinutes: offset,
		Client:        strings.TrimSpace(c.Query("client")),
	}))
}
