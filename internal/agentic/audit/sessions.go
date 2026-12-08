// Package audit keeps a bounded in-memory view of per-session routing and
// prompt-cache behaviour so operators can confirm that session affinity keeps
// threads on one credential and that cache reads dominate cache writes.
package audit

import (
	"container/list"
	"context"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/usage"
)

const defaultMaxSessions = 2000

// SessionStats aggregates usage records for one session.
type SessionStats struct {
	SessionID        string    `json:"session_id"`
	Provider         string    `json:"provider"`
	Model            string    `json:"model"`
	AuthID           string    `json:"auth_id"`
	AuthIndex        string    `json:"auth_index,omitempty"`
	AuthSwitches     int       `json:"auth_switches"`
	Requests         int64     `json:"requests"`
	Failures         int64     `json:"failures"`
	InputTokens      int64     `json:"input_tokens"`
	OutputTokens     int64     `json:"output_tokens"`
	CacheReadTokens  int64     `json:"cache_read_tokens"`
	CacheWriteTokens int64     `json:"cache_write_tokens"`
	CacheHitRatio    float64   `json:"cache_hit_ratio"`
	FirstSeen        time.Time `json:"first_seen"`
	LastSeen         time.Time `json:"last_seen"`
	LastLatencyMS    int64     `json:"last_latency_ms"`
	LastTTFTMS       int64     `json:"last_ttft_ms"`
}

// SessionTracker is a usage.Plugin that maintains the per-session view.
type SessionTracker struct {
	mu       sync.Mutex
	max      int
	order    *list.List
	sessions map[string]*list.Element
	now      func() time.Time
	// path is the snapshot file; empty disables persistence. dirty marks
	// unsaved changes so the flush loop only writes when something moved.
	path  string
	dirty bool
}

type entry struct {
	key   string
	stats SessionStats
}

// NewSessionTracker builds a tracker bounded to max sessions (LRU eviction).
func NewSessionTracker(max int) *SessionTracker {
	if max <= 0 {
		max = defaultMaxSessions
	}
	return &SessionTracker{max: max, order: list.New(), sessions: map[string]*list.Element{}, now: func() time.Time { return time.Now().UTC() }}
}

// HandleUsage implements usage.Plugin.
func (t *SessionTracker) HandleUsage(_ context.Context, record usage.Record) {
	if t == nil {
		return
	}
	sessionID := strings.TrimSpace(record.SessionID)
	if sessionID == "" {
		return
	}
	key := strings.ToLower(strings.TrimSpace(record.Provider)) + "|" + sessionID
	now := t.now()
	if !record.RequestedAt.IsZero() {
		now = record.RequestedAt.UTC()
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	el, ok := t.sessions[key]
	if !ok {
		el = t.order.PushFront(&entry{key: key, stats: SessionStats{
			SessionID: sessionID, Provider: record.Provider, Model: record.Model, AuthID: record.AuthID, AuthIndex: record.AuthIndex, FirstSeen: now,
		}})
		t.sessions[key] = el
		for t.order.Len() > t.max {
			oldest := t.order.Back()
			t.order.Remove(oldest)
			delete(t.sessions, oldest.Value.(*entry).key)
		}
	} else {
		t.order.MoveToFront(el)
	}
	st := &el.Value.(*entry).stats
	if record.AuthID != "" && st.AuthID != "" && st.AuthID != record.AuthID {
		st.AuthSwitches++
	}
	if record.AuthID != "" {
		st.AuthID = record.AuthID
		st.AuthIndex = record.AuthIndex
	}
	if record.Model != "" {
		st.Model = record.Model
	}
	st.Requests++
	if record.Failed {
		st.Failures++
	}
	st.InputTokens += record.Detail.InputTokens
	st.OutputTokens += record.Detail.OutputTokens
	st.CacheReadTokens += record.Detail.CacheReadTokens + record.Detail.CachedTokens
	st.CacheWriteTokens += record.Detail.CacheCreationTokens
	if total := st.CacheReadTokens + st.CacheWriteTokens + st.InputTokens; total > 0 {
		st.CacheHitRatio = float64(st.CacheReadTokens) / float64(total)
	}
	st.LastSeen = now
	st.LastLatencyMS = record.Latency.Milliseconds()
	st.LastTTFTMS = record.TTFT.Milliseconds()
	t.dirty = true
}

// Sessions returns tracked sessions, most recently active first.
func (t *SessionTracker) Sessions() []SessionStats {
	t.mu.Lock()
	defer t.mu.Unlock()
	out := make([]SessionStats, 0, t.order.Len())
	for el := t.order.Front(); el != nil; el = el.Next() {
		out = append(out, el.Value.(*entry).stats)
	}
	return out
}

// Summary aggregates all tracked sessions.
type Summary struct {
	Sessions         int     `json:"sessions"`
	SessionsSwitched int     `json:"sessions_with_auth_switches"`
	CacheReadTokens  int64   `json:"cache_read_tokens"`
	CacheWriteTokens int64   `json:"cache_write_tokens"`
	InputTokens      int64   `json:"input_tokens"`
	CacheHitRatio    float64 `json:"cache_hit_ratio"`
}

// RegisterRoutes mounts GET /agentic/sessions under the management group.
func (t *SessionTracker) RegisterRoutes(group *gin.RouterGroup) {
	group.GET("/agentic/sessions", t.handleSessions)
}

func (t *SessionTracker) handleSessions(c *gin.Context) {
	sessions := t.Sessions()
	provider := strings.ToLower(strings.TrimSpace(c.Query("provider")))
	filtered := sessions[:0]
	for _, s := range sessions {
		if provider != "" && !strings.EqualFold(s.Provider, provider) {
			continue
		}
		filtered = append(filtered, s)
	}
	if c.Query("sort") == "switches" {
		sort.SliceStable(filtered, func(i, j int) bool { return filtered[i].AuthSwitches > filtered[j].AuthSwitches })
	}
	summary := Summary{Sessions: len(filtered)}
	for _, s := range filtered {
		if s.AuthSwitches > 0 {
			summary.SessionsSwitched++
		}
		summary.CacheReadTokens += s.CacheReadTokens
		summary.CacheWriteTokens += s.CacheWriteTokens
		summary.InputTokens += s.InputTokens
	}
	if total := summary.CacheReadTokens + summary.CacheWriteTokens + summary.InputTokens; total > 0 {
		summary.CacheHitRatio = float64(summary.CacheReadTokens) / float64(total)
	}
	c.JSON(http.StatusOK, gin.H{"summary": summary, "sessions": filtered})
}
