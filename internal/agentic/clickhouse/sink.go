package clickhouse

import (
	"bytes"
	"compress/gzip"
	"context"
	"os"
	"sync"
	"sync/atomic"
	"time"

	"github.com/MoeForge/moego/json"
	log "github.com/sirupsen/logrus"
)

const queueCapacity = 10000

// Sink batches rows and inserts them, spooling to disk on failure.
type Sink struct {
	settings Settings
	client   *Client
	spool    *Spool
	queue    chan *Row
	stop     chan struct{}
	done     chan struct{}
	once     sync.Once
	started  atomic.Bool
	healthy  atomic.Bool
	dropped  atomic.Int64
	inserted atomic.Int64
	spooled  atomic.Int64
	failed   atomic.Int64
	now      func() time.Time

	statusMu  sync.Mutex
	lastFlush time.Time
	lastError string
	ring      throughputRing
}

// Throughput returns per-minute sink activity for the last `minutes` minutes.
func (s *Sink) Throughput(minutes int) Throughput {
	return s.ring.snapshot(s.now(), minutes)
}

// NewSink builds a sink. Call Start to begin flushing.
func NewSink(settings Settings, client *Client, spool *Spool) *Sink {
	return &Sink{settings: settings, client: client, spool: spool, queue: make(chan *Row, queueCapacity),
		stop: make(chan struct{}), done: make(chan struct{}), now: time.Now}
}

// Stats reports counters for the management API.
type Stats struct {
	Healthy    bool   `json:"healthy"`
	Queued     int    `json:"queued"`
	Inserted   int64  `json:"inserted"`
	Spooled    int64  `json:"spooled"`
	Dropped    int64  `json:"dropped"`
	Failed     int64  `json:"failed"`
	SpoolSize  int64  `json:"spool_bytes"`
	SpoolFiles int    `json:"spool_files"`
	LastFlush  string `json:"last_flush,omitempty"`
	LastError  string `json:"last_error,omitempty"`
}

// Stats returns a snapshot of counters.
func (s *Sink) Stats() Stats {
	st := Stats{Healthy: s.healthy.Load(), Queued: len(s.queue), Inserted: s.inserted.Load(), Spooled: s.spooled.Load(), Dropped: s.dropped.Load(), Failed: s.failed.Load()}
	if s.spool != nil {
		st.SpoolSize = s.spool.Size()
		st.SpoolFiles = len(s.spool.Files())
	}
	s.statusMu.Lock()
	if !s.lastFlush.IsZero() {
		st.LastFlush = s.lastFlush.UTC().Format(time.RFC3339)
	}
	st.LastError = s.lastError
	s.statusMu.Unlock()
	return st
}

func (s *Sink) noteInsertOK() {
	s.statusMu.Lock()
	s.lastFlush = s.now()
	s.lastError = ""
	s.statusMu.Unlock()
}

func (s *Sink) noteInsertError(err error) {
	s.failed.Add(1)
	s.statusMu.Lock()
	s.lastError = err.Error()
	s.statusMu.Unlock()
}

// Enqueue adds a row without blocking; rows are dropped (and counted) when the queue is full.
func (s *Sink) Enqueue(row *Row) {
	if s == nil || row == nil {
		return
	}
	select {
	case s.queue <- row:
	default:
		if s.dropped.Add(1)%1000 == 1 {
			log.Warnf("agentic clickhouse: queue full, dropping rows (total dropped %d)", s.dropped.Load())
		}
	}
}

// Start runs the flush loop until ctx is cancelled or Close is called.
func (s *Sink) Start(ctx context.Context) {
	if !s.started.CompareAndSwap(false, true) {
		return
	}
	go s.run(ctx)
}

func (s *Sink) run(ctx context.Context) {
	defer close(s.done)
	ticker := time.NewTicker(s.settings.FlushInterval)
	defer ticker.Stop()
	replay := time.NewTicker(30 * time.Second)
	defer replay.Stop()
	batch := make([]*Row, 0, s.settings.BatchSize)
	flush := func() {
		if len(batch) == 0 {
			return
		}
		s.flushBatch(context.Background(), batch)
		batch = batch[:0]
	}
	for {
		select {
		case <-ctx.Done():
			s.drain(&batch)
			flush()
			return
		case <-s.stop:
			s.drain(&batch)
			flush()
			return
		case row := <-s.queue:
			batch = append(batch, row)
			if len(batch) >= s.settings.BatchSize {
				flush()
			}
		case <-ticker.C:
			flush()
		case <-replay.C:
			s.replaySpool(context.Background())
		}
	}
}

func (s *Sink) drain(batch *[]*Row) {
	for {
		select {
		case row := <-s.queue:
			*batch = append(*batch, row)
			if len(*batch) >= s.settings.BatchSize {
				s.flushBatch(context.Background(), *batch)
				*batch = (*batch)[:0]
			}
		default:
			return
		}
	}
}

// Flush synchronously writes the queued rows (used by tests and shutdown).
func (s *Sink) Flush(ctx context.Context) {
	var batch []*Row
	s.drain(&batch)
	if len(batch) > 0 {
		s.flushBatch(ctx, batch)
	}
}

// Close stops the loop and flushes what is queued.
func (s *Sink) Close() {
	s.once.Do(func() {
		close(s.stop)
		if !s.started.Load() {
			s.Flush(context.Background())
			return
		}
		select {
		case <-s.done:
		case <-time.After(10 * time.Second):
			log.Warn("agentic clickhouse: flush on close timed out")
		}
	})
}

// Encode serialises rows as gzip JSONEachRow.
func Encode(rows []*Row) ([]byte, error) {
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	for _, row := range rows {
		line, errMarshal := json.Marshal(row)
		if errMarshal != nil {
			return nil, errMarshal
		}
		if _, errWrite := gz.Write(append(line, '\n')); errWrite != nil {
			return nil, errWrite
		}
	}
	if errClose := gz.Close(); errClose != nil {
		return nil, errClose
	}
	return buf.Bytes(), nil
}

func (s *Sink) flushBatch(ctx context.Context, rows []*Row) {
	payload, errEncode := Encode(rows)
	if errEncode != nil {
		log.Warnf("agentic clickhouse: encode batch: %v", errEncode)
		return
	}
	if s.client != nil {
		errInsert := s.client.InsertJSONEachRow(ctx, tableRequests, payload)
		if errInsert == nil {
			s.inserted.Add(int64(len(rows)))
			s.ring.add(s.now(), int64(len(rows)), int64(len(payload)), 0, 0, 0)
			s.noteInsertOK()
			if !s.healthy.Swap(true) {
				log.Info("agentic clickhouse: connected")
			}
			return
		}
		s.noteInsertError(errInsert)
		s.ring.add(s.now(), 0, 0, 0, 0, 1)
		if s.healthy.Swap(false) {
			log.Warnf("agentic clickhouse: insert failed, spooling: %v", errInsert)
		}
	}
	if s.spool == nil {
		s.dropped.Add(int64(len(rows)))
		s.ring.add(s.now(), 0, 0, 0, int64(len(rows)), 0)
		return
	}
	if errSpool := s.spool.Put(payload); errSpool != nil {
		log.Warnf("agentic clickhouse: spool write failed: %v", errSpool)
		s.dropped.Add(int64(len(rows)))
		s.ring.add(s.now(), 0, 0, 0, int64(len(rows)), 0)
		return
	}
	s.spooled.Add(int64(len(rows)))
	s.ring.add(s.now(), 0, 0, int64(len(rows)), 0, 0)
}

// replaySpool re-sends spooled batches oldest first, stopping at the first failure.
func (s *Sink) replaySpool(ctx context.Context) {
	if s.spool == nil || s.client == nil {
		return
	}
	for _, path := range s.spool.Files() {
		payload, errRead := os.ReadFile(path)
		if errRead != nil {
			_ = s.spool.Remove(path)
			continue
		}
		if errInsert := s.client.InsertJSONEachRow(ctx, tableRequests, payload); errInsert != nil {
			s.noteInsertError(errInsert)
			s.healthy.Store(false)
			return
		}
		s.noteInsertOK()
		s.healthy.Store(true)
		_ = s.spool.Remove(path)
	}
}

// ReplaySpool is the exported hook for tests and the management refresh endpoint.
func (s *Sink) ReplaySpool(ctx context.Context) { s.replaySpool(ctx) }
