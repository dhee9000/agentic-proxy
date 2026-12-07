package quota

import (
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

// RegisterRoutes mounts the quota API under the given management group.
// Paths (relative to /v8/management):
//
//	GET  /agentic/quota/accounts
//	GET  /agentic/quota/pool?provider=claude&kind=weekly&from=&to=&step=15m&lookback=3h&burn=1&accounts=1
//	POST /agentic/quota/refresh[?auth_index=]
//	GET  /agentic/quota/t3-source
func (s *Service) RegisterRoutes(group *gin.RouterGroup) {
	g := group.Group("/agentic/quota")
	g.GET("/accounts", s.handleAccounts)
	g.GET("/pool", s.handlePool)
	g.POST("/refresh", s.handleRefresh)
	g.GET("/t3-source", s.handleT3Source)
}

func (s *Service) handleAccounts(c *gin.Context) {
	accounts, errList := s.Accounts()
	if errList != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": errList.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"generated_at":  s.now(),
		"poll_interval": s.interval.String(),
		"plan_weights":  s.planWeights,
		"accounts":      accounts,
	})
}

func (s *Service) handlePool(c *gin.Context) {
	opts := PoolOptions{
		Provider: strings.ToLower(strings.TrimSpace(c.DefaultQuery("provider", "claude"))),
		Kind:     Kind(strings.ToLower(strings.TrimSpace(c.DefaultQuery("kind", string(KindWeekly))))),
		Now:      s.now(),
	}
	if opts.Kind != KindWeekly && opts.Kind != KindSession {
		c.JSON(http.StatusBadRequest, gin.H{"error": "kind must be weekly or session"})
		return
	}
	var errParse error
	if opts.From, errParse = parseTimeParam(c.Query("from")); errParse != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid from"})
		return
	}
	if opts.To, errParse = parseTimeParam(c.Query("to")); errParse != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid to"})
		return
	}
	if raw := c.Query("step"); raw != "" {
		if opts.Step, errParse = time.ParseDuration(raw); errParse != nil || opts.Step < time.Minute {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid step"})
			return
		}
	}
	if raw := c.Query("lookback"); raw != "" {
		if opts.Lookback, errParse = time.ParseDuration(raw); errParse != nil || opts.Lookback < 5*time.Minute {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid lookback"})
			return
		}
	}
	if raw := c.Query("burn"); raw != "" {
		if opts.BurnMultiplier, errParse = strconv.ParseFloat(raw, 64); errParse != nil || opts.BurnMultiplier < 0 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid burn"})
			return
		}
	}
	opts.IncludeAccounts = c.Query("accounts") == "1" || c.Query("accounts") == "true"
	result, errPool := s.Pool(opts)
	if errPool != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": errPool.Error()})
		return
	}
	c.JSON(http.StatusOK, result)
}

func (s *Service) handleRefresh(c *gin.Context) {
	manager := s.managerRef()
	if manager == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "auth manager unavailable"})
		return
	}
	authIndex := strings.TrimSpace(c.Query("auth_index"))
	if authIndex == "" {
		s.PollAll(c.Request.Context())
		c.JSON(http.StatusOK, gin.H{"status": "ok", "scope": "all"})
		return
	}
	for _, auth := range manager.List() {
		auth.EnsureIndex()
		if auth.Index != authIndex && auth.ID != authIndex {
			continue
		}
		if errPoll := s.PollAuth(c.Request.Context(), auth); errPoll != nil {
			c.JSON(http.StatusBadGateway, gin.H{"error": errPoll.Error(), "auth_index": auth.Index})
			return
		}
		cooldowns := []coreauth.CooldownView{}
		if live, ok := manager.GetByID(auth.ID); ok && live != nil {
			cooldowns = coreauth.CooldownSnapshotForAuth(live, s.now())
		}
		c.JSON(http.StatusOK, gin.H{"status": "ok", "auth_index": auth.Index, "cooldowns": cooldowns})
		return
	}
	c.JSON(http.StatusNotFound, gin.H{"error": "auth not found"})
}

// handleT3Source renders the T3 Code "Add HTTP source" quota schema (version 1).
func (s *Service) handleT3Source(c *gin.Context) {
	accounts, errList := s.Accounts()
	if errList != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": errList.Error()})
		return
	}
	instance := strings.TrimSpace(c.Query("providerInstanceId"))
	out := make([]gin.H, 0, len(accounts))
	for _, snap := range accounts {
		if snap.Disabled || len(snap.Windows) == 0 {
			continue
		}
		label := snap.Nickname
		if label == "" {
			label = snap.Email
		}
		if label == "" {
			label = snap.AuthID
		}
		windows := make([]gin.H, 0, len(snap.Windows))
		for _, w := range snap.Windows {
			entry := gin.H{
				"id":          w.ID,
				"kind":        string(w.Kind),
				"label":       w.Label,
				"usedPercent": w.UsedPercent,
			}
			if !w.ResetsAt.IsZero() {
				entry["resetsAt"] = w.ResetsAt.UTC().Format(time.RFC3339)
			}
			windows = append(windows, entry)
		}
		entry := gin.H{"id": snap.AuthID, "label": snap.Provider + ": " + label, "windows": windows}
		if instance != "" {
			entry["providerInstanceId"] = instance
		}
		out = append(out, entry)
	}
	c.JSON(http.StatusOK, gin.H{"version": 1, "accounts": out})
}

func parseTimeParam(raw string) (time.Time, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return time.Time{}, nil
	}
	if epoch, errInt := strconv.ParseInt(raw, 10, 64); errInt == nil {
		if epoch > 1e12 {
			epoch /= 1000
		}
		return time.Unix(epoch, 0).UTC(), nil
	}
	return time.Parse(time.RFC3339, raw)
}
