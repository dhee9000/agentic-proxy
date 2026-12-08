package events

import (
	"bufio"
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

// readUntil reads SSE lines until want appears, returning everything read.
func readUntil(t *testing.T, reader *bufio.Reader, want string) []string {
	t.Helper()
	var lines []string
	for {
		line, errRead := reader.ReadString('\n')
		if errRead != nil {
			t.Fatalf("stream ended before %q: %v (lines so far: %q)", want, errRead, lines)
		}
		line = strings.TrimRight(line, "\r\n")
		lines = append(lines, line)
		if strings.Contains(line, want) {
			return lines
		}
	}
}

func newTestServer(t *testing.T, broker *Broker, heartbeat time.Duration) *httptest.Server {
	t.Helper()
	gin.SetMode(gin.TestMode)
	router := gin.New()
	NewHandler(broker, heartbeat).RegisterRoutes(router.Group("/v8/management"))
	server := httptest.NewServer(router)
	t.Cleanup(server.Close)
	return server
}

func TestHandlerReplaysThenStreamsLive(t *testing.T) {
	broker := NewBroker(10, 10)
	broker.Publish(Event{Type: TypeRequestEnd, RequestID: "old", Model: "m"})
	server := newTestServer(t, broker, time.Hour)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, server.URL+"/v8/management/agentic/events", nil)
	resp, errDo := http.DefaultClient.Do(req)
	if errDo != nil {
		t.Fatalf("request: %v", errDo)
	}
	defer func() { _ = resp.Body.Close() }()
	if ct := resp.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/event-stream") {
		t.Fatalf("content-type = %q", ct)
	}
	reader := bufio.NewReader(resp.Body)
	lines := readUntil(t, reader, `"request_id":"old"`)
	if lines[0] != ": connected" || lines[len(lines)-2] != "event: request_end" {
		t.Fatalf("replay framing: %q", lines)
	}

	// The handler is subscribed once the replay has been written, so a live
	// publish now must reach the client.
	broker.Publish(Event{Type: TypeRequestEnd, RequestID: "live", Failed: true})
	lines = readUntil(t, reader, `"request_id":"live"`)
	if !strings.Contains(lines[len(lines)-1], `"failed":true`) {
		t.Fatalf("live payload: %q", lines[len(lines)-1])
	}

	cancel()
	// The subscription must be released once the client goes away.
	deadline := time.Now().Add(5 * time.Second)
	for broker.Subscribers() != 0 {
		if time.Now().After(deadline) {
			t.Fatalf("subscribers = %d after cancel", broker.Subscribers())
		}
		time.Sleep(time.Millisecond)
	}
}

func TestHandlerHeartbeat(t *testing.T) {
	broker := NewBroker(10, 10)
	server := newTestServer(t, broker, time.Millisecond)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, server.URL+"/v8/management/agentic/events", nil)
	resp, errDo := http.DefaultClient.Do(req)
	if errDo != nil {
		t.Fatalf("request: %v", errDo)
	}
	defer func() { _ = resp.Body.Close() }()
	readUntil(t, bufio.NewReader(resp.Body), ": ping")
}

func TestHandlerNilBroker(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	NewHandler(nil, 0).RegisterRoutes(router.Group("/v8/management"))
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v8/management/agentic/events", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d", rec.Code)
	}
}
