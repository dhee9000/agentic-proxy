// Package snapshot holds the small shared pieces the fork's in-memory
// aggregators use to survive a hub restart: an atomic file writer, a reader,
// and a flush loop that runs on a fixed interval and once more on shutdown.
package snapshot

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
)

// DefaultInterval is how often a dirty aggregator is flushed to disk.
const DefaultInterval = 60 * time.Second

// Path resolves name inside the hub's auth directory (the same directory that
// holds the quota bbolt file), falling back to "auths" when unset.
func Path(cfg *config.Config, name string) string {
	dir := "auths"
	if cfg != nil && strings.TrimSpace(cfg.AuthDir) != "" {
		dir = cfg.AuthDir
	}
	return filepath.Join(dir, name)
}

// Write stores data at path atomically: a temp file in the same directory is
// fsynced and renamed over the target, so readers never see a torn snapshot.
func Write(path string, data []byte) error {
	if strings.TrimSpace(path) == "" {
		return errors.New("snapshot: empty path")
	}
	dir := filepath.Dir(path)
	if errMkdir := os.MkdirAll(dir, 0o700); errMkdir != nil {
		return fmt.Errorf("snapshot: create dir: %w", errMkdir)
	}
	tmp, errTmp := os.CreateTemp(dir, filepath.Base(path)+".*.tmp")
	if errTmp != nil {
		return fmt.Errorf("snapshot: create temp: %w", errTmp)
	}
	tmpName := tmp.Name()
	cleanup := func() { _ = os.Remove(tmpName) }
	if _, errWrite := tmp.Write(data); errWrite != nil {
		_ = tmp.Close()
		cleanup()
		return fmt.Errorf("snapshot: write temp: %w", errWrite)
	}
	if errSync := tmp.Sync(); errSync != nil {
		_ = tmp.Close()
		cleanup()
		return fmt.Errorf("snapshot: sync temp: %w", errSync)
	}
	if errClose := tmp.Close(); errClose != nil {
		cleanup()
		return fmt.Errorf("snapshot: close temp: %w", errClose)
	}
	if errChmod := os.Chmod(tmpName, 0o600); errChmod != nil {
		cleanup()
		return fmt.Errorf("snapshot: chmod temp: %w", errChmod)
	}
	if errRename := os.Rename(tmpName, path); errRename != nil {
		cleanup()
		return fmt.Errorf("snapshot: rename: %w", errRename)
	}
	return nil
}

// Read returns the file contents, or (nil, nil) when no snapshot exists yet.
func Read(path string) ([]byte, error) {
	data, errRead := os.ReadFile(path)
	if errRead != nil {
		if errors.Is(errRead, fs.ErrNotExist) {
			return nil, nil
		}
		return nil, fmt.Errorf("snapshot: read %s: %w", path, errRead)
	}
	return data, nil
}

// Run calls flush every interval until ctx is cancelled, then once more so a
// graceful shutdown never loses the last partial minute.
func Run(ctx context.Context, interval time.Duration, flush func()) {
	if interval <= 0 {
		interval = DefaultInterval
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			flush()
			return
		case <-ticker.C:
			flush()
		}
	}
}
