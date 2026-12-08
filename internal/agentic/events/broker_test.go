package events

import (
	"context"
	"strconv"
	"testing"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/usage"
)

func drain(ch <-chan Event) []Event {
	var out []Event
	for {
		select {
		case e, ok := <-ch:
			if !ok {
				return out
			}
			out = append(out, e)
		default:
			return out
		}
	}
}

func TestBrokerFanOutAndCancel(t *testing.T) {
	b := NewBroker(10, 10)
	a, cancelA := b.Subscribe(context.Background())
	c, cancelC := b.Subscribe(context.Background())
	defer cancelC()
	b.Publish(Event{Type: TypeRequestEnd, RequestID: "r1"})
	b.Publish(Event{Type: TypeRequestStart, RequestID: "r2"})
	if got := drain(a); len(got) != 2 || got[0].RequestID != "r1" || got[1].RequestID != "r2" || got[0].TS == "" {
		t.Fatalf("subscriber a got %+v", got)
	}
	if got := drain(c); len(got) != 2 {
		t.Fatalf("subscriber c got %+v", got)
	}
	cancelA()
	cancelA() // idempotent
	if b.Subscribers() != 1 {
		t.Fatalf("subscribers = %d, want 1", b.Subscribers())
	}
	if _, open := <-a; open {
		t.Fatal("cancelled channel should be closed")
	}
	b.Publish(Event{Type: TypeRequestEnd, RequestID: "r3"})
	if got := drain(c); len(got) != 1 || got[0].RequestID != "r3" {
		t.Fatalf("surviving subscriber got %+v", got)
	}
}

func TestBrokerDropsOldestForSlowSubscriber(t *testing.T) {
	b := NewBroker(1, 2) // capacity 3
	ch, cancel := b.Subscribe(context.Background())
	defer cancel()
	for i := 0; i < 5; i++ {
		b.Publish(Event{Type: TypeRequestStart, RequestID: strconv.Itoa(i)})
	}
	got := drain(ch)
	if len(got) != 3 || got[0].RequestID != "2" || got[2].RequestID != "4" {
		t.Fatalf("queued = %+v, want the newest three", got)
	}
	if b.Dropped() != 2 {
		t.Fatalf("dropped = %d, want 2", b.Dropped())
	}
}

func TestBrokerReplayRingOnSubscribe(t *testing.T) {
	b := NewBroker(3, 8)
	for i := 0; i < 5; i++ {
		b.Publish(Event{Type: TypeRequestEnd, RequestID: strconv.Itoa(i)})
	}
	b.Publish(Event{Type: TypeRequestStart, RequestID: "start"}) // starts are not replayed
	if ring := b.Replay(); len(ring) != 3 || ring[0].RequestID != "2" {
		t.Fatalf("ring = %+v", ring)
	}
	ch, cancel := b.Subscribe(context.Background())
	defer cancel()
	got := drain(ch)
	if len(got) != 3 || got[0].RequestID != "2" || got[2].RequestID != "4" {
		t.Fatalf("replay = %+v", got)
	}
}

func TestBrokerSubscribeEndsWithContext(t *testing.T) {
	b := NewBroker(0, 0)
	ctx, cancelCtx := context.WithCancel(context.Background())
	ch, cancel := b.Subscribe(ctx)
	defer cancel()
	cancelCtx()
	select {
	case _, open := <-ch:
		if open {
			t.Fatal("expected closed channel")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("channel did not close after context cancel")
	}
}

func TestFromRecord(t *testing.T) {
	at := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	rec := usage.Record{
		TraceID: "abcd1234", Provider: "Claude", Model: "claude-fable-5-1", Alias: "fable", APIKey: "sk-abcdefghijkl",
		SessionID: "s1", AuthID: "auth-1", RequestedAt: at, Latency: 1500 * time.Millisecond, Failed: true,
		Fail:   usage.Failure{StatusCode: 429, Code: "rate_limited"},
		Detail: usage.Detail{InputTokens: 10, OutputTokens: 20, CacheReadTokens: 30, CachedTokens: 5, CacheCreationTokens: 7},
	}
	e := FromRecord(rec, func(id string) string { return id + "@example.com" })
	if e.Type != TypeRequestEnd || e.RequestID != "abcd1234" || e.Client != "sk-…ijkl" || e.Provider != "claude" {
		t.Fatalf("identity fields: %+v", e)
	}
	if e.APIKeyHash == "" || len(e.APIKeyHash) != 16 {
		t.Fatalf("api key hash = %q", e.APIKeyHash)
	}
	if e.AuthEmail != "auth-1@example.com" || !e.Failed || e.Status != 429 || e.FailureCode != "rate_limited" || e.LatencyMS != 1500 {
		t.Fatalf("status fields: %+v", e)
	}
	if e.CacheReadTokens != 35 || e.CacheWriteTokens != 7 || e.TS != "2026-12-08T10:00:01.5Z" {
		t.Fatalf("tokens/ts: %+v", e)
	}
	ok := FromRecord(usage.Record{RequestID: "x"}, nil)
	if ok.Status != 200 || ok.Model != "unknown" || ok.Client != "unattributed" || ok.RequestID != "x" {
		t.Fatalf("defaults: %+v", ok)
	}
}
