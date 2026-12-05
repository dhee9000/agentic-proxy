package quota

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/MoeForge/moego/json"
	bolt "go.etcd.io/bbolt"
)

// Store persists account snapshots and per-window samples.
type Store interface {
	// PutSnapshot stores the latest snapshot and appends a sample per window.
	PutSnapshot(snap AccountSnapshot) error
	// Snapshot returns the latest snapshot for a credential.
	Snapshot(authID string) (AccountSnapshot, bool, error)
	// Snapshots returns every stored snapshot.
	Snapshots() ([]AccountSnapshot, error)
	// Samples returns samples for a window within [from, to], oldest first.
	Samples(authID, windowID string, from, to time.Time) ([]Sample, error)
	// Delete removes a credential's snapshot and samples.
	Delete(authID string) error
	// Prune removes samples observed before the cutoff.
	Prune(before time.Time) error
	Close() error
}

var (
	bucketLatest  = []byte("latest")
	bucketSamples = []byte("samples")
)

// BoltStore is a bbolt-backed Store.
type BoltStore struct {
	db *bolt.DB
	mu sync.Mutex
	// minSampleGap suppresses near-duplicate samples from busy credentials.
	minSampleGap time.Duration
}

// OpenBolt opens (creating if needed) the quota database at path.
func OpenBolt(path string) (*BoltStore, error) {
	if path == "" {
		return nil, fmt.Errorf("quota store: empty path")
	}
	if errMkdir := os.MkdirAll(filepath.Dir(path), 0o700); errMkdir != nil {
		return nil, fmt.Errorf("quota store: create dir: %w", errMkdir)
	}
	db, errOpen := bolt.Open(path, 0o600, &bolt.Options{Timeout: 5 * time.Second})
	if errOpen != nil {
		return nil, fmt.Errorf("quota store: open %s: %w", path, errOpen)
	}
	errInit := db.Update(func(tx *bolt.Tx) error {
		if _, err := tx.CreateBucketIfNotExists(bucketLatest); err != nil {
			return err
		}
		_, err := tx.CreateBucketIfNotExists(bucketSamples)
		return err
	})
	if errInit != nil {
		_ = db.Close()
		return nil, fmt.Errorf("quota store: init: %w", errInit)
	}
	return &BoltStore{db: db, minSampleGap: 30 * time.Second}, nil
}

// Close closes the database.
func (s *BoltStore) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

func tsKey(t time.Time) []byte {
	buf := make([]byte, 8)
	binary.BigEndian.PutUint64(buf, uint64(t.Unix()))
	return buf
}

func tsFromKey(key []byte) time.Time {
	if len(key) != 8 {
		return time.Time{}
	}
	return time.Unix(int64(binary.BigEndian.Uint64(key)), 0).UTC()
}

type sampleRecord struct {
	U float64 `json:"u"`
	R int64   `json:"r,omitempty"`
}

// PutSnapshot implements Store.
func (s *BoltStore) PutSnapshot(snap AccountSnapshot) error {
	if snap.AuthID == "" {
		return fmt.Errorf("quota store: snapshot without auth id")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	payload, errMarshal := json.Marshal(snap)
	if errMarshal != nil {
		return fmt.Errorf("quota store: marshal snapshot: %w", errMarshal)
	}
	return s.db.Update(func(tx *bolt.Tx) error {
		if err := tx.Bucket(bucketLatest).Put([]byte(snap.AuthID), payload); err != nil {
			return err
		}
		authBucket, errBucket := tx.Bucket(bucketSamples).CreateBucketIfNotExists([]byte(snap.AuthID))
		if errBucket != nil {
			return errBucket
		}
		for _, w := range snap.Windows {
			if w.ObservedAt.IsZero() {
				continue
			}
			wb, errWB := authBucket.CreateBucketIfNotExists([]byte(w.ID))
			if errWB != nil {
				return errWB
			}
			rec := sampleRecord{U: math.Round(w.UsedPercent*100) / 100}
			if !w.ResetsAt.IsZero() {
				rec.R = w.ResetsAt.Unix()
			}
			if lastKey, lastVal := wb.Cursor().Last(); lastKey != nil {
				var last sampleRecord
				if json.Unmarshal(lastVal, &last) == nil && last == rec && w.ObservedAt.Sub(tsFromKey(lastKey)) < s.minSampleGap {
					continue
				}
			}
			encoded, errEnc := json.Marshal(rec)
			if errEnc != nil {
				return errEnc
			}
			if err := wb.Put(tsKey(w.ObservedAt), encoded); err != nil {
				return err
			}
		}
		return nil
	})
}

// Snapshot implements Store.
func (s *BoltStore) Snapshot(authID string) (AccountSnapshot, bool, error) {
	var snap AccountSnapshot
	found := false
	errView := s.db.View(func(tx *bolt.Tx) error {
		raw := tx.Bucket(bucketLatest).Get([]byte(authID))
		if raw == nil {
			return nil
		}
		found = true
		return json.Unmarshal(raw, &snap)
	})
	return snap, found, errView
}

// Snapshots implements Store.
func (s *BoltStore) Snapshots() ([]AccountSnapshot, error) {
	var out []AccountSnapshot
	errView := s.db.View(func(tx *bolt.Tx) error {
		return tx.Bucket(bucketLatest).ForEach(func(_, v []byte) error {
			var snap AccountSnapshot
			if errDecode := json.Unmarshal(bytes.Clone(v), &snap); errDecode != nil {
				return errDecode
			}
			out = append(out, snap)
			return nil
		})
	})
	return out, errView
}

// Samples implements Store.
func (s *BoltStore) Samples(authID, windowID string, from, to time.Time) ([]Sample, error) {
	var out []Sample
	errView := s.db.View(func(tx *bolt.Tx) error {
		authBucket := tx.Bucket(bucketSamples).Bucket([]byte(authID))
		if authBucket == nil {
			return nil
		}
		wb := authBucket.Bucket([]byte(windowID))
		if wb == nil {
			return nil
		}
		c := wb.Cursor()
		var k, v []byte
		if from.IsZero() {
			k, v = c.First()
		} else {
			k, v = c.Seek(tsKey(from))
		}
		for ; k != nil; k, v = c.Next() {
			at := tsFromKey(k)
			if !to.IsZero() && at.After(to) {
				break
			}
			var rec sampleRecord
			if errDecode := json.Unmarshal(v, &rec); errDecode != nil {
				return errDecode
			}
			sample := Sample{At: at, UsedPercent: rec.U}
			if rec.R > 0 {
				sample.ResetsAt = time.Unix(rec.R, 0).UTC()
			}
			out = append(out, sample)
		}
		return nil
	})
	return out, errView
}

// Delete implements Store.
func (s *BoltStore) Delete(authID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.db.Update(func(tx *bolt.Tx) error {
		if err := tx.Bucket(bucketLatest).Delete([]byte(authID)); err != nil {
			return err
		}
		samples := tx.Bucket(bucketSamples)
		if samples.Bucket([]byte(authID)) == nil {
			return nil
		}
		return samples.DeleteBucket([]byte(authID))
	})
}

// Prune implements Store.
func (s *BoltStore) Prune(before time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	cutoff := tsKey(before)
	return s.db.Update(func(tx *bolt.Tx) error {
		return tx.Bucket(bucketSamples).ForEachBucket(func(authKey []byte) error {
			authBucket := tx.Bucket(bucketSamples).Bucket(authKey)
			return authBucket.ForEachBucket(func(windowKey []byte) error {
				wb := authBucket.Bucket(windowKey)
				c := wb.Cursor()
				var stale [][]byte
				for k, _ := c.First(); k != nil && bytes.Compare(k, cutoff) < 0; k, _ = c.Next() {
					stale = append(stale, bytes.Clone(k))
				}
				for _, k := range stale {
					if err := wb.Delete(k); err != nil {
						return err
					}
				}
				return nil
			})
		})
	})
}
