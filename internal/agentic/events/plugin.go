package events

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strings"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/agentic/stats"
	"github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/usage"
)

// Plugin is a usage.Plugin that turns each finished request into a
// request_end event. It observes the same usage.Record the stats tracker and
// the ClickHouse joiner consume, so the Live page agrees with both.
type Plugin struct {
	broker       *Broker
	resolveEmail func(authID string) string
}

// NewPlugin builds the adapter; resolveEmail may be nil.
func NewPlugin(broker *Broker, resolveEmail func(string) string) *Plugin {
	return &Plugin{broker: broker, resolveEmail: resolveEmail}
}

// HandleUsage implements usage.Plugin.
func (p *Plugin) HandleUsage(_ context.Context, record usage.Record) {
	if p == nil || p.broker == nil {
		return
	}
	p.broker.Publish(FromRecord(record, p.resolveEmail))
}

// FromRecord maps a usage record to a request_end event.
func FromRecord(record usage.Record, resolveEmail func(string) string) Event {
	at := record.RequestedAt
	if at.IsZero() {
		at = time.Now()
	}
	if record.Latency > 0 {
		at = at.Add(record.Latency)
	}
	d := record.Detail
	e := Event{
		Type:             TypeRequestEnd,
		TS:               at.UTC().Format(time.RFC3339Nano),
		RequestID:        firstNonEmpty(record.TraceID, record.RequestID),
		Client:           stats.ClientLabel(record.APIKey),
		APIKeyHash:       hashAPIKey(record.APIKey),
		SessionID:        record.SessionID,
		Provider:         strings.ToLower(strings.TrimSpace(record.Provider)),
		Model:            strings.TrimSpace(record.Model),
		Alias:            record.Alias,
		AuthID:           record.AuthID,
		Status:           http.StatusOK,
		Failed:           record.Failed,
		LatencyMS:        record.Latency.Milliseconds(),
		InputTokens:      d.InputTokens,
		OutputTokens:     d.OutputTokens,
		CacheReadTokens:  d.CacheReadTokens + d.CachedTokens,
		CacheWriteTokens: d.CacheCreationTokens,
	}
	if e.Model == "" {
		e.Model = "unknown"
	}
	if record.Failed {
		e.Status = record.Fail.StatusCode
		e.FailureCode = record.Fail.Code
	}
	if resolveEmail != nil && record.AuthID != "" {
		e.AuthEmail = resolveEmail(record.AuthID)
	}
	return e
}

// hashAPIKey matches the clickhouse Row's api_key_hash (first 8 bytes of the
// SHA-256, hex) so the Live page can link into the Requests archive.
func hashAPIKey(key string) string {
	key = strings.TrimSpace(key)
	if key == "" {
		return ""
	}
	sum := sha256.Sum256([]byte(key))
	return hex.EncodeToString(sum[:8])
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}
