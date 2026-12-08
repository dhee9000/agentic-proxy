package stats

import (
	"context"
	"time"

	log "github.com/sirupsen/logrus"
)

// SummaryProvider answers a dashboard summary from a durable store (the
// ClickHouse archive). It is consulted before the in-memory tracker; any error
// falls back to memory so the dashboard never goes blank.
type SummaryProvider interface {
	Summarize(ctx context.Context, q Query) (Summary, error)
}

// SetProvider installs the preferred summary source; nil clears it.
func (t *Tracker) SetProvider(p SummaryProvider) {
	if t == nil {
		return
	}
	t.mu.Lock()
	t.provider = p
	t.mu.Unlock()
}

// SummarizeWithFallback tries the installed provider first and falls back to
// the tracker when none is installed or the provider errors.
func (t *Tracker) SummarizeWithFallback(ctx context.Context, q Query) Summary {
	t.mu.Lock()
	p := t.provider
	t.mu.Unlock()
	if p != nil {
		out, errSummary := p.Summarize(ctx, q)
		if errSummary == nil {
			out.Source = SourceClickHouse
			return out
		}
		log.Debugf("agentic stats: summary provider failed, using memory: %v", errSummary)
	}
	return t.Summarize(q)
}

// SetClock overrides the tracker's clock (tests and adapters that must agree
// on "now").
func (t *Tracker) SetClock(now func() time.Time) {
	if t == nil || now == nil {
		return
	}
	t.mu.Lock()
	t.now = now
	t.mu.Unlock()
}
