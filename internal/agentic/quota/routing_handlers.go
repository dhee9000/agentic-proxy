package quota

import (
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
)

// RegisterRoutingRoutes mounts the routing diagnostics:
//
//	GET /agentic/routing/plan?provider=claude&model=claude-fable-5-1
func (s *Service) RegisterRoutingRoutes(group *gin.RouterGroup) {
	group.GET("/agentic/routing/plan", s.handleRoutingPlan)
}

func (s *Service) handleRoutingPlan(c *gin.Context) {
	manager := s.managerRef()
	if manager == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "auth manager unavailable"})
		return
	}
	provider := strings.ToLower(strings.TrimSpace(c.DefaultQuery("provider", "claude")))
	model := strings.TrimSpace(c.Query("model"))
	now := s.now()
	var candidates []*coreauth.Auth
	for _, auth := range manager.List() {
		if !strings.EqualFold(strings.TrimSpace(auth.Provider), provider) {
			continue
		}
		candidates = append(candidates, auth)
	}
	ranked := coreauth.RankSoonestReset(candidates, model, now, s)
	out := make([]gin.H, 0, len(ranked))
	for position, entry := range ranked {
		entry.Auth.EnsureIndex()
		available := !entry.Auth.Disabled && coreauth.IsAuthAvailableForModel(entry.Auth, model, now)
		row := gin.H{
			"rank":       position + 1,
			"auth_id":    entry.Auth.ID,
			"auth_index": entry.Auth.Index,
			"email":      authEmail(entry.Auth),
			"nickname":   strings.TrimSpace(entry.Auth.Attributes["note"]),
			"disabled":   entry.Auth.Disabled,
			"available":  available,
			"known":      entry.Info.Known,
			"exhausted":  entry.Info.Exhausted,
			"remaining":  round2(entry.Info.Remaining),
			"window_id":  entry.Info.WindowID,
			"reason":     rankReason(entry, available),
		}
		if !entry.Info.ResetAt.IsZero() {
			row["reset_at"] = entry.Info.ResetAt.UTC().Format(time.RFC3339)
			row["reset_in"] = entry.Info.ResetAt.Sub(now).Round(time.Minute).String()
		}
		out = append(out, row)
	}
	c.JSON(http.StatusOK, gin.H{
		"provider":   provider,
		"model":      model,
		"now":        now,
		"strategy":   "soonest-reset-first",
		"headroom":   s.Headroom(),
		"candidates": out,
	})
}

func rankReason(entry coreauth.RankedAuth, available bool) string {
	switch {
	case entry.Auth.Disabled:
		return "disabled"
	case !available:
		return "cooling down or blocked for model"
	case !entry.Info.Known:
		return "no quota observation yet"
	case entry.Info.Exhausted:
		return "below headroom"
	default:
		return "drain order by soonest reset"
	}
}
