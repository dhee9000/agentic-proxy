package clickhouse

import (
	"sync"
	"time"
)

// throughputBuckets is how many one-minute buckets the sink remembers (2 h).
const throughputBuckets = 120

// ThroughputPoint is one minute of sink activity.
type ThroughputPoint struct {
	At       string `json:"at"`
	Inserted int64  `json:"inserted"`
	Bytes    int64  `json:"bytes"`
	Spooled  int64  `json:"spooled"`
	Dropped  int64  `json:"dropped"`
	Failed   int64  `json:"failed"`
}

// Throughput is the series the status endpoint returns so the panel can draw
// rows per minute instead of a counter that only moves when something breaks.
type Throughput struct {
	Bucket string            `json:"bucket"`
	Points []ThroughputPoint `json:"points"`
}

type throughputRing struct {
	mu      sync.Mutex
	minutes [throughputBuckets]time.Time
	points  [throughputBuckets]ThroughputPoint
}

func (r *throughputRing) add(now time.Time, inserted, bytes, spooled, dropped, failed int64) {
	minute := now.UTC().Truncate(time.Minute)
	idx := int(minute.Unix()/60) % throughputBuckets
	r.mu.Lock()
	defer r.mu.Unlock()
	if !r.minutes[idx].Equal(minute) {
		r.minutes[idx] = minute
		r.points[idx] = ThroughputPoint{}
	}
	p := &r.points[idx]
	p.Inserted += inserted
	p.Bytes += bytes
	p.Spooled += spooled
	p.Dropped += dropped
	p.Failed += failed
}

// snapshot returns the last `minutes` buckets ending at now, oldest first,
// with empty minutes filled in so the chart has a continuous axis.
func (r *throughputRing) snapshot(now time.Time, minutes int) Throughput {
	if minutes <= 0 || minutes > throughputBuckets {
		minutes = throughputBuckets
	}
	end := now.UTC().Truncate(time.Minute)
	out := Throughput{Bucket: "1m", Points: make([]ThroughputPoint, 0, minutes)}
	r.mu.Lock()
	defer r.mu.Unlock()
	for i := minutes - 1; i >= 0; i-- {
		minute := end.Add(-time.Duration(i) * time.Minute)
		idx := int(minute.Unix()/60) % throughputBuckets
		p := ThroughputPoint{At: minute.Format(time.RFC3339)}
		if r.minutes[idx].Equal(minute) {
			p = r.points[idx]
			p.At = minute.Format(time.RFC3339)
		}
		out.Points = append(out.Points, p)
	}
	return out
}
