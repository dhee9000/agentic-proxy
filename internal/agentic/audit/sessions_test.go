package audit

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/usage"
)

func TestSessionTrackerAggregatesAndDetectsSwitches(t *testing.T) {
	tracker := NewSessionTracker(2)
	base := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	rec := func(session, auth string, read, write int64, at time.Time) usage.Record {
		return usage.Record{Provider: "claude", Model: "claude-fable-5-1", SessionID: session, AuthID: auth, RequestedAt: at,
			Detail: usage.Detail{InputTokens: 100, OutputTokens: 10, CacheReadTokens: read, CacheCreationTokens: write}}
	}
	tracker.HandleUsage(context.Background(), rec("s1", "a", 1000, 100, base))
	tracker.HandleUsage(context.Background(), rec("s1", "a", 2000, 0, base.Add(time.Minute)))
	tracker.HandleUsage(context.Background(), rec("s1", "b", 0, 3000, base.Add(2*time.Minute)))
	tracker.HandleUsage(context.Background(), rec("s2", "a", 10, 10, base.Add(3*time.Minute)))
	tracker.HandleUsage(context.Background(), usage.Record{Provider: "claude", SessionID: "", AuthID: "a"})
	tracker.HandleUsage(context.Background(), rec("s3", "a", 1, 1, base.Add(4*time.Minute)))

	sessions := tracker.Sessions()
	if len(sessions) != 2 || sessions[0].SessionID != "s3" || sessions[1].SessionID != "s2" {
		t.Fatalf("sessions = %#v, want s1 evicted and s3 newest", sessions)
	}

	tracker = NewSessionTracker(10)
	tracker.HandleUsage(context.Background(), rec("s1", "a", 1000, 100, base))
	tracker.HandleUsage(context.Background(), rec("s1", "a", 2000, 0, base.Add(time.Minute)))
	tracker.HandleUsage(context.Background(), rec("s1", "b", 0, 3000, base.Add(2*time.Minute)))
	s1 := tracker.Sessions()[0]
	if s1.Requests != 3 || s1.AuthSwitches != 1 || s1.AuthID != "b" || s1.CacheReadTokens != 3000 || s1.CacheWriteTokens != 3100 {
		t.Fatalf("s1 = %#v", s1)
	}
	if !s1.FirstSeen.Equal(base) || !s1.LastSeen.Equal(base.Add(2*time.Minute)) {
		t.Fatalf("times = %v %v", s1.FirstSeen, s1.LastSeen)
	}

	gin.SetMode(gin.TestMode)
	router := gin.New()
	tracker.RegisterRoutes(router.Group("/v8/management"))
	rec2 := httptest.NewRecorder()
	router.ServeHTTP(rec2, httptest.NewRequest(http.MethodGet, "/v8/management/agentic/sessions?provider=claude&sort=switches", nil))
	if rec2.Code != 200 || !strings.Contains(rec2.Body.String(), `"sessions_with_auth_switches":1`) {
		t.Fatalf("sessions endpoint: %d %s", rec2.Code, rec2.Body.String())
	}
}
