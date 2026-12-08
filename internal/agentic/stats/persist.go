package stats

import (
	"context"
	"fmt"
	"sort"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/agentic/snapshot"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	log "github.com/sirupsen/logrus"
)

// FileName is the snapshot file written next to the quota bbolt database.
const FileName = "agentic-stats.json"

// snapshotVersion is bumped whenever the on-disk layout changes; a mismatch
// is logged and the file ignored rather than guessed at.
const snapshotVersion = 1

// FilePath resolves the snapshot location for cfg.
func FilePath(cfg *config.Config) string { return snapshot.Path(cfg, FileName) }

type snapshotCell struct {
	Provider string `json:"provider"`
	Model    string `json:"model"`
	Client   string `json:"client"`
	Counters
}

type snapshotHour struct {
	Hour  int64          `json:"hour"`
	Cells []snapshotCell `json:"cells"`
}

type snapshotFile struct {
	Version int            `json:"version"`
	SavedAt time.Time      `json:"saved_at"`
	Hours   []snapshotHour `json:"hours"`
}

// SetPath enables persistence to path. Load and Flush are no-ops without it.
func (t *Tracker) SetPath(path string) {
	t.mu.Lock()
	t.path = path
	t.mu.Unlock()
}

// Load replaces the in-memory buckets with the snapshot at the configured
// path, dropping hours older than retention. A missing file is not an error.
func (t *Tracker) Load() error {
	if t == nil {
		return nil
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.path == "" {
		return nil
	}
	data, errRead := snapshot.Read(t.path)
	if errRead != nil {
		return errRead
	}
	if len(data) == 0 {
		return nil
	}
	var file snapshotFile
	if errDecode := json.Unmarshal(data, &file); errDecode != nil {
		return fmt.Errorf("stats: decode %s: %w", t.path, errDecode)
	}
	if file.Version != snapshotVersion {
		return fmt.Errorf("stats: %s has version %d, want %d", t.path, file.Version, snapshotVersion)
	}
	now := t.now()
	cutoff := now.Add(-t.retention).Truncate(time.Hour).Unix()
	hours := make(map[int64]map[cellKey]*Counters, len(file.Hours))
	for _, h := range file.Hours {
		if h.Hour < cutoff || len(h.Cells) == 0 {
			continue
		}
		cells := make(map[cellKey]*Counters, len(h.Cells))
		for _, c := range h.Cells {
			key := cellKey{provider: c.Provider, model: c.Model, client: c.Client}
			counters := c.Counters
			if existing, ok := cells[key]; ok {
				existing.add(&counters)
				continue
			}
			cells[key] = &counters
		}
		hours[h.Hour] = cells
	}
	t.hours = hours
	t.lastPrune = now.Truncate(time.Hour).Unix()
	t.dirty = false
	return nil
}

// Flush writes the buckets to the configured path when anything changed since
// the last write. It is safe to call from the flush loop and from Close.
func (t *Tracker) Flush() error {
	if t == nil {
		return nil
	}
	t.mu.Lock()
	if t.path == "" || !t.dirty {
		t.mu.Unlock()
		return nil
	}
	file := snapshotFile{Version: snapshotVersion, SavedAt: t.now(), Hours: make([]snapshotHour, 0, len(t.hours))}
	for hour, cells := range t.hours {
		h := snapshotHour{Hour: hour, Cells: make([]snapshotCell, 0, len(cells))}
		for key, c := range cells {
			h.Cells = append(h.Cells, snapshotCell{Provider: key.provider, Model: key.model, Client: key.client, Counters: *c})
		}
		sort.Slice(h.Cells, func(i, j int) bool {
			a, b := h.Cells[i], h.Cells[j]
			if a.Provider != b.Provider {
				return a.Provider < b.Provider
			}
			if a.Model != b.Model {
				return a.Model < b.Model
			}
			return a.Client < b.Client
		})
		file.Hours = append(file.Hours, h)
	}
	sort.Slice(file.Hours, func(i, j int) bool { return file.Hours[i].Hour < file.Hours[j].Hour })
	path := t.path
	t.dirty = false
	t.mu.Unlock()

	data, errEncode := json.Marshal(file)
	if errEncode != nil {
		t.markDirty()
		return fmt.Errorf("stats: encode snapshot: %w", errEncode)
	}
	if errWrite := snapshot.Write(path, data); errWrite != nil {
		t.markDirty()
		return fmt.Errorf("stats: %w", errWrite)
	}
	return nil
}

func (t *Tracker) markDirty() {
	t.mu.Lock()
	t.dirty = true
	t.mu.Unlock()
}

// Run flushes every interval while dirty and once more when ctx is cancelled.
func (t *Tracker) Run(ctx context.Context, interval time.Duration) {
	if t == nil {
		return
	}
	snapshot.Run(ctx, interval, func() {
		if errFlush := t.Flush(); errFlush != nil {
			log.Warnf("agentic stats: %v", errFlush)
		}
	})
}
