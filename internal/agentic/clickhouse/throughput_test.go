package clickhouse

import (
	"testing"
	"time"
)

func TestThroughputRingBucketsByMinute(t *testing.T) {
	var r throughputRing
	base := time.Date(2026, 12, 7, 14, 0, 30, 0, time.UTC)
	r.add(base, 5, 1000, 0, 0, 0)
	r.add(base.Add(10*time.Second), 3, 500, 0, 0, 0)
	r.add(base.Add(time.Minute), 0, 0, 2, 0, 1)
	got := r.snapshot(base.Add(time.Minute), 3)
	if len(got.Points) != 3 || got.Bucket != "1m" {
		t.Fatalf("snapshot = %#v", got)
	}
	if got.Points[0].Inserted != 0 || got.Points[0].At != "2026-12-07T13:59:00Z" {
		t.Fatalf("empty minute should be filled: %#v", got.Points[0])
	}
	if p := got.Points[1]; p.Inserted != 8 || p.Bytes != 1500 {
		t.Fatalf("first minute = %#v", p)
	}
	if p := got.Points[2]; p.Spooled != 2 || p.Failed != 1 || p.Inserted != 0 {
		t.Fatalf("second minute = %#v", p)
	}
}

func TestThroughputRingEvictsOldMinutes(t *testing.T) {
	var r throughputRing
	base := time.Date(2026, 12, 7, 14, 0, 0, 0, time.UTC)
	r.add(base, 1, 1, 0, 0, 0)
	later := base.Add(throughputBuckets * time.Minute)
	r.add(later, 7, 7, 0, 0, 0)
	got := r.snapshot(later, 1)
	if got.Points[0].Inserted != 7 {
		t.Fatalf("bucket reused across the ring must reset: %#v", got.Points[0])
	}
}
