package clickhouse

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// Spool persists gzip JSONEachRow batches on disk while ClickHouse is down.
type Spool struct {
	dir      string
	maxBytes int64
	mu       sync.Mutex
}

// NewSpool prepares the spool directory.
func NewSpool(dir string, maxBytes int64) (*Spool, error) {
	if errMkdir := os.MkdirAll(dir, 0o700); errMkdir != nil {
		return nil, fmt.Errorf("spool dir: %w", errMkdir)
	}
	return &Spool{dir: dir, maxBytes: maxBytes}, nil
}

// Put writes a batch and trims the oldest files past the cap.
func (s *Spool) Put(batch []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	name := filepath.Join(s.dir, fmt.Sprintf("%020d.jsonl.gz", time.Now().UnixNano()))
	if errWrite := os.WriteFile(name, batch, 0o600); errWrite != nil {
		return errWrite
	}
	return s.trimLocked()
}

// Files lists spooled batches oldest first.
func (s *Spool) Files() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.filesLocked()
}

func (s *Spool) filesLocked() []string {
	entries, errRead := os.ReadDir(s.dir)
	if errRead != nil {
		return nil
	}
	var files []string
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".jsonl.gz") {
			continue
		}
		files = append(files, filepath.Join(s.dir, entry.Name()))
	}
	sort.Strings(files)
	return files
}

// Size returns total bytes spooled.
func (s *Spool) Size() int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	var total int64
	for _, f := range s.filesLocked() {
		if info, errStat := os.Stat(f); errStat == nil {
			total += info.Size()
		}
	}
	return total
}

func (s *Spool) trimLocked() error {
	if s.maxBytes <= 0 {
		return nil
	}
	files := s.filesLocked()
	sizes := make([]int64, len(files))
	var total int64
	for i, f := range files {
		if info, errStat := os.Stat(f); errStat == nil {
			sizes[i] = info.Size()
			total += sizes[i]
		}
	}
	for i := 0; i < len(files) && total > s.maxBytes; i++ {
		if errRemove := os.Remove(files[i]); errRemove != nil && !os.IsNotExist(errRemove) {
			return errRemove
		}
		total -= sizes[i]
	}
	return nil
}

// Remove deletes a replayed batch.
func (s *Spool) Remove(path string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if errRemove := os.Remove(path); errRemove != nil && !os.IsNotExist(errRemove) {
		return errRemove
	}
	return nil
}
