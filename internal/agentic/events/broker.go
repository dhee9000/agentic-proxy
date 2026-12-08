// Package events is a bounded in-process fan-out of request lifecycle events
// that feeds the panel's Live page over Server-Sent Events. Nothing here
// persists; a ring of recent end events lets a new subscriber draw a picture
// before the next request arrives.
package events

import (
	"context"
	"sync"
	"sync/atomic"
	"time"
)

// Event types. Only request_end is produced today: the upstream auth manager
// exposes no pre-execution hook, and the request logger only sees a stream
// once the upstream has answered, so starts are not observable without a new
// upstream hook point.
const (
	TypeRequestStart = "request_start"
	TypeRequestEnd   = "request_end"
)

// Event is one request lifecycle observation. Token fields are only set on
// request_end. Identity fields are already masked (client) or hashed (key).
type Event struct {
	Type             string `json:"type"`
	TS               string `json:"ts"`
	RequestID        string `json:"request_id"`
	Client           string `json:"client"`
	APIKeyHash       string `json:"api_key_hash"`
	SessionID        string `json:"session_id"`
	Provider         string `json:"provider"`
	Model            string `json:"model"`
	Alias            string `json:"alias"`
	AuthID           string `json:"auth_id"`
	AuthEmail        string `json:"auth_email"`
	Status           int    `json:"status"`
	Failed           bool   `json:"failed"`
	FailureCode      string `json:"failure_code"`
	LatencyMS        int64  `json:"latency_ms"`
	InputTokens      int64  `json:"input_tokens"`
	OutputTokens     int64  `json:"output_tokens"`
	CacheReadTokens  int64  `json:"cache_read_tokens"`
	CacheWriteTokens int64  `json:"cache_write_tokens"`
}

const (
	// DefaultRingSize is how many end events a late subscriber receives.
	DefaultRingSize = 200
	// DefaultBuffer is the per-subscriber channel capacity beyond the ring.
	DefaultBuffer = 256
)

type subscriber struct {
	ch chan Event
}

// Broker fans events out to subscribers. A subscriber that falls behind loses
// its oldest queued event rather than blocking the publisher.
type Broker struct {
	mu       sync.Mutex
	subs     map[*subscriber]struct{}
	ring     []Event
	ringSize int
	buffer   int
	dropped  atomic.Int64
	now      func() time.Time
}

// NewBroker builds a broker; non-positive sizes select the defaults.
func NewBroker(ringSize, buffer int) *Broker {
	if ringSize <= 0 {
		ringSize = DefaultRingSize
	}
	if buffer <= 0 {
		buffer = DefaultBuffer
	}
	return &Broker{subs: map[*subscriber]struct{}{}, ringSize: ringSize, buffer: buffer, now: time.Now}
}

// Publish records end events in the ring and delivers e to every subscriber.
func (b *Broker) Publish(e Event) {
	if b == nil {
		return
	}
	if e.TS == "" {
		e.TS = b.now().UTC().Format(time.RFC3339Nano)
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if e.Type == TypeRequestEnd {
		if len(b.ring) == b.ringSize {
			copy(b.ring, b.ring[1:])
			b.ring = b.ring[:len(b.ring)-1]
		}
		b.ring = append(b.ring, e)
	}
	for sub := range b.subs {
		select {
		case sub.ch <- e:
			continue
		default:
		}
		// Slow consumer: make room by discarding its oldest event.
		select {
		case <-sub.ch:
			b.dropped.Add(1)
		default:
		}
		select {
		case sub.ch <- e:
		default:
			b.dropped.Add(1)
		}
	}
}

// Subscribe returns a channel preloaded with the replay ring, followed by live
// events. The channel closes when cancel is called or ctx ends.
func (b *Broker) Subscribe(ctx context.Context) (<-chan Event, func()) {
	sub := &subscriber{ch: make(chan Event, b.ringSize+b.buffer)}
	b.mu.Lock()
	for _, e := range b.ring {
		sub.ch <- e
	}
	b.subs[sub] = struct{}{}
	b.mu.Unlock()

	var once sync.Once
	cancel := func() {
		once.Do(func() {
			b.mu.Lock()
			delete(b.subs, sub)
			close(sub.ch)
			b.mu.Unlock()
		})
	}
	if ctx != nil {
		go func() {
			<-ctx.Done()
			cancel()
		}()
	}
	return sub.ch, cancel
}

// Dropped reports how many events were discarded for slow subscribers.
func (b *Broker) Dropped() int64 { return b.dropped.Load() }

// Subscribers reports the current subscriber count.
func (b *Broker) Subscribers() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.subs)
}

// Replay returns a copy of the ring, oldest first.
func (b *Broker) Replay() []Event {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := make([]Event, len(b.ring))
	copy(out, b.ring)
	return out
}
