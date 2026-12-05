package clickhouse

import (
	"context"
	"sync"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/usage"
)

const (
	rowHold   = 5 * time.Second
	usageHold = 2 * time.Minute
)

// Joiner pairs request rows from the logging middleware with usage records from
// the executor by request id. Whichever side arrives second completes the row.
type Joiner struct {
	mu           sync.Mutex
	rows         map[string]*pendingRow
	usage        map[string]*pendingUsage
	emit         func(*Row)
	resolveEmail func(string) string
	now          func() time.Time
}

type pendingRow struct {
	row *Row
	at  time.Time
}

type pendingUsage struct {
	record usage.Record
	at     time.Time
}

// NewJoiner builds a joiner that hands finished rows to emit.
func NewJoiner(emit func(*Row), resolveEmail func(string) string) *Joiner {
	return &Joiner{rows: map[string]*pendingRow{}, usage: map[string]*pendingUsage{}, emit: emit, resolveEmail: resolveEmail, now: time.Now}
}

// AddRow registers a request row; it is emitted now if usage already arrived.
func (j *Joiner) AddRow(row *Row) {
	if j == nil || row == nil {
		return
	}
	if row.RequestID == "" {
		j.emit(row)
		return
	}
	j.mu.Lock()
	if pending, ok := j.usage[row.RequestID]; ok {
		delete(j.usage, row.RequestID)
		j.mu.Unlock()
		row.applyUsage(pending.record, j.resolveEmail)
		j.emit(row)
		return
	}
	j.rows[row.RequestID] = &pendingRow{row: row, at: j.now()}
	j.mu.Unlock()
}

// HandleUsage implements usage.Plugin.
func (j *Joiner) HandleUsage(_ context.Context, record usage.Record) {
	if j == nil {
		return
	}
	key := record.TraceID
	if key == "" {
		return
	}
	j.mu.Lock()
	if pending, ok := j.rows[key]; ok {
		delete(j.rows, key)
		j.mu.Unlock()
		pending.row.applyUsage(record, j.resolveEmail)
		j.emit(pending.row)
		return
	}
	j.usage[key] = &pendingUsage{record: record, at: j.now()}
	j.mu.Unlock()
}

// Sweep emits rows that waited too long for usage and forgets stale usage.
func (j *Joiner) Sweep() {
	now := j.now()
	j.mu.Lock()
	var expired []*Row
	for key, pending := range j.rows {
		if now.Sub(pending.at) >= rowHold {
			expired = append(expired, pending.row)
			delete(j.rows, key)
		}
	}
	for key, pending := range j.usage {
		if now.Sub(pending.at) >= usageHold {
			delete(j.usage, key)
		}
	}
	j.mu.Unlock()
	for _, row := range expired {
		j.emit(row)
	}
}

// Run sweeps periodically until ctx ends.
func (j *Joiner) Run(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			j.Sweep()
		}
	}
}

// Pending reports queue sizes for diagnostics.
func (j *Joiner) Pending() (rows, usageRecords int) {
	j.mu.Lock()
	defer j.mu.Unlock()
	return len(j.rows), len(j.usage)
}
