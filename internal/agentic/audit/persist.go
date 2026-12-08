package audit

import (
	"container/list"
	"context"
	"fmt"
	"time"

	"github.com/MoeForge/moego/json"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/agentic/snapshot"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	log "github.com/sirupsen/logrus"
)

// FileName is the snapshot file written next to the quota bbolt database.
const FileName = "agentic-sessions.json"

// snapshotVersion is bumped whenever the on-disk layout changes.
const snapshotVersion = 1

// FilePath resolves the snapshot location for cfg.
func FilePath(cfg *config.Config) string { return snapshot.Path(cfg, FileName) }

type snapshotEntry struct {
	Key string `json:"key"`
	SessionStats
}

type snapshotFile struct {
	Version int             `json:"version"`
	SavedAt time.Time       `json:"saved_at"`
	Max     int             `json:"max"`
	Entries []snapshotEntry `json:"entries"`
}

// SetPath enables persistence to path. Load and Flush are no-ops without it.
func (t *SessionTracker) SetPath(path string) {
	t.mu.Lock()
	t.path = path
	t.mu.Unlock()
}

// Load replaces the tracked sessions with the snapshot at the configured
// path, keeping LRU order and honouring the current bound. A missing file is
// not an error.
func (t *SessionTracker) Load() error {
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
		return fmt.Errorf("sessions: decode %s: %w", t.path, errDecode)
	}
	if file.Version != snapshotVersion {
		return fmt.Errorf("sessions: %s has version %d, want %d", t.path, file.Version, snapshotVersion)
	}
	t.order.Init()
	t.sessions = make(map[string]*list.Element, len(file.Entries))
	// Entries are stored most recent first; PushBack keeps that order.
	for _, e := range file.Entries {
		if e.Key == "" {
			continue
		}
		if _, dup := t.sessions[e.Key]; dup {
			continue
		}
		if t.order.Len() >= t.max {
			break
		}
		t.sessions[e.Key] = t.order.PushBack(&entry{key: e.Key, stats: e.SessionStats})
	}
	t.dirty = false
	return nil
}

// Flush writes the sessions to the configured path when anything changed
// since the last write.
func (t *SessionTracker) Flush() error {
	if t == nil {
		return nil
	}
	t.mu.Lock()
	if t.path == "" || !t.dirty {
		t.mu.Unlock()
		return nil
	}
	file := snapshotFile{Version: snapshotVersion, SavedAt: t.now(), Max: t.max, Entries: make([]snapshotEntry, 0, t.order.Len())}
	for el := t.order.Front(); el != nil; el = el.Next() {
		e := el.Value.(*entry)
		file.Entries = append(file.Entries, snapshotEntry{Key: e.key, SessionStats: e.stats})
	}
	path := t.path
	t.dirty = false
	t.mu.Unlock()

	data, errEncode := json.Marshal(file)
	if errEncode != nil {
		t.markDirty()
		return fmt.Errorf("sessions: encode snapshot: %w", errEncode)
	}
	if errWrite := snapshot.Write(path, data); errWrite != nil {
		t.markDirty()
		return fmt.Errorf("sessions: %w", errWrite)
	}
	return nil
}

func (t *SessionTracker) markDirty() {
	t.mu.Lock()
	t.dirty = true
	t.mu.Unlock()
}

// Run flushes every interval while dirty and once more when ctx is cancelled.
func (t *SessionTracker) Run(ctx context.Context, interval time.Duration) {
	if t == nil {
		return
	}
	snapshot.Run(ctx, interval, func() {
		if errFlush := t.Flush(); errFlush != nil {
			log.Warnf("agentic sessions: %v", errFlush)
		}
	})
}
