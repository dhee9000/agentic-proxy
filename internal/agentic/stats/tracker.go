// Package stats keeps a bounded hourly aggregate of request and token usage
// by model and client key so the dashboard can answer "how much, how well,
// which model, which client" for a period without ClickHouse. The aggregate
// lives in memory and is snapshotted to agentic-stats.json (see persist.go)
// so a hub restart does not zero the dashboard; when the ClickHouse sink is
// up, the summary is served from the archive instead (see provider.go).
package stats

import (
	"context"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/usage"
)

// Retention covers the longest period (30d) plus its comparison period.
const defaultRetention = 61 * 24 * time.Hour

// UnattributedClient labels requests that carried no client API key.
const UnattributedClient = "unattributed"

// maxTrendSeries caps per-model series in the trend; the rest fold into "other".
const maxTrendSeries = 6

type cellKey struct {
	provider string
	model    string
	client   string
}

// Counters is one aggregate of requests and tokens.
type Counters struct {
	Requests         int64 `json:"requests"`
	Success          int64 `json:"success"`
	Failed           int64 `json:"failed"`
	InputTokens      int64 `json:"input_tokens"`
	OutputTokens     int64 `json:"output_tokens"`
	CacheReadTokens  int64 `json:"cache_read_tokens"`
	CacheWriteTokens int64 `json:"cache_write_tokens"`
	ReasoningTokens  int64 `json:"reasoning_tokens"`
	TotalTokens      int64 `json:"total_tokens"`
}

func (c *Counters) add(o *Counters) {
	c.Requests += o.Requests
	c.Success += o.Success
	c.Failed += o.Failed
	c.InputTokens += o.InputTokens
	c.OutputTokens += o.OutputTokens
	c.CacheReadTokens += o.CacheReadTokens
	c.CacheWriteTokens += o.CacheWriteTokens
	c.ReasoningTokens += o.ReasoningTokens
	c.TotalTokens += o.TotalTokens
}

// Tracker is a usage.Plugin that buckets records by hour.
type Tracker struct {
	mu        sync.Mutex
	retention time.Duration
	hours     map[int64]map[cellKey]*Counters
	lastPrune int64
	now       func() time.Time
	// path is the snapshot file; empty disables persistence. dirty marks
	// unsaved changes so the flush loop only writes when something moved.
	path  string
	dirty bool
	// provider, when set, answers summaries from ClickHouse ahead of memory.
	provider SummaryProvider
}

// NewTracker builds a tracker; retention <= 0 selects the default (61 days).
func NewTracker(retention time.Duration) *Tracker {
	if retention <= 0 {
		retention = defaultRetention
	}
	return &Tracker{
		retention: retention,
		hours:     map[int64]map[cellKey]*Counters{},
		now:       func() time.Time { return time.Now().UTC() },
	}
}

// ClientLabel masks a client API key so the dashboard can attribute traffic
// without exposing the key: first 3 and last 4 characters.
func ClientLabel(apiKey string) string {
	key := strings.TrimSpace(apiKey)
	if key == "" {
		return UnattributedClient
	}
	if len(key) <= 3 {
		return "…"
	}
	if len(key) <= 10 {
		return key[:1] + "…" + key[len(key)-2:]
	}
	return key[:3] + "…" + key[len(key)-4:]
}

// HandleUsage implements usage.Plugin.
func (t *Tracker) HandleUsage(_ context.Context, record usage.Record) {
	if t == nil {
		return
	}
	at := t.now()
	if !record.RequestedAt.IsZero() {
		at = record.RequestedAt.UTC()
	}
	hour := at.Truncate(time.Hour).Unix()
	key := cellKey{
		provider: strings.ToLower(strings.TrimSpace(record.Provider)),
		model:    strings.TrimSpace(record.Model),
		client:   ClientLabel(record.APIKey),
	}
	if key.model == "" {
		key.model = "unknown"
	}
	d := record.Detail
	cacheRead := d.CacheReadTokens + d.CachedTokens
	delta := Counters{
		Requests:         1,
		InputTokens:      d.InputTokens,
		OutputTokens:     d.OutputTokens,
		CacheReadTokens:  cacheRead,
		CacheWriteTokens: d.CacheCreationTokens,
		ReasoningTokens:  d.ReasoningTokens,
		TotalTokens:      d.InputTokens + d.OutputTokens + cacheRead + d.CacheCreationTokens,
	}
	if record.Failed {
		delta.Failed = 1
	} else {
		delta.Success = 1
	}

	t.mu.Lock()
	defer t.mu.Unlock()
	cells, ok := t.hours[hour]
	if !ok {
		cells = map[cellKey]*Counters{}
		t.hours[hour] = cells
	}
	c, ok := cells[key]
	if !ok {
		c = &Counters{}
		cells[key] = c
	}
	c.add(&delta)
	t.dirty = true
	t.pruneLocked(t.now())
}

func (t *Tracker) pruneLocked(now time.Time) {
	hour := now.Truncate(time.Hour).Unix()
	if hour == t.lastPrune {
		return
	}
	t.lastPrune = hour
	cutoff := now.Add(-t.retention).Truncate(time.Hour).Unix()
	for h := range t.hours {
		if h < cutoff {
			delete(t.hours, h)
		}
	}
}

// Period identifies a dashboard range.
type Period string

// Supported periods.
const (
	PeriodToday Period = "today"
	Period24h   Period = "24h"
	Period7d    Period = "7d"
	Period30d   Period = "30d"
)

// Query selects a summary.
type Query struct {
	Period Period
	// OffsetMinutes is the viewer's UTC offset (minutes east), used for day boundaries.
	OffsetMinutes int
	// Client filters by masked client label; empty means all.
	Client string
}

// Share is one row of a breakdown.
type Share struct {
	Name string `json:"name"`
	Counters
}

// TrendPoint is one chart bucket. Tokens is folded to the chart series;
// Models and Clients carry unfolded per-row totals for sparklines.
type TrendPoint struct {
	At       time.Time        `json:"at"`
	Requests int64            `json:"requests"`
	Failed   int64            `json:"failed"`
	Tokens   map[string]int64 `json:"tokens"`
	Models   map[string]int64 `json:"models"`
	Clients  map[string]int64 `json:"clients"`
}

func newTrendPoint(start int64) *TrendPoint {
	return &TrendPoint{At: time.Unix(start, 0).UTC(), Tokens: map[string]int64{}, Models: map[string]int64{}, Clients: map[string]int64{}}
}

// Summary is the dashboard payload for one period.
type Summary struct {
	Period        Period       `json:"period"`
	From          time.Time    `json:"from"`
	To            time.Time    `json:"to"`
	PreviousFrom  time.Time    `json:"previous_from"`
	PreviousTo    time.Time    `json:"previous_to"`
	Bucket        string       `json:"bucket"`
	Totals        Counters     `json:"totals"`
	Previous      Counters     `json:"previous"`
	Models        []Share      `json:"models"`
	Clients       []Share      `json:"clients"`
	ClientOptions []string     `json:"client_options"`
	Series        []string     `json:"series"`
	Trend         []TrendPoint `json:"trend"`
	// Source names the backing store that answered: "clickhouse" or "memory".
	Source string `json:"source"`
}

// Summary sources.
const (
	SourceMemory     = "memory"
	SourceClickHouse = "clickhouse"
)

// Range resolves a period to [from, to) plus the equal-length previous range.
func Range(period Period, now time.Time, offsetMinutes int) (from, to, prevFrom, prevTo time.Time, bucket string) {
	loc := time.FixedZone("viewer", offsetMinutes*60)
	local := now.In(loc)
	midnight := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, loc)
	to = now
	switch period {
	case Period24h:
		from = now.Truncate(time.Hour).Add(-23 * time.Hour)
		bucket = "hour"
	case Period7d:
		from = midnight.AddDate(0, 0, -6)
		bucket = "day"
	case Period30d:
		from = midnight.AddDate(0, 0, -29)
		bucket = "day"
	default:
		from = midnight
		bucket = "hour"
	}
	span := to.Sub(from)
	prevFrom = from.Add(-span)
	prevTo = from
	return from.UTC(), to.UTC(), prevFrom.UTC(), prevTo.UTC(), bucket
}

// Summarize aggregates the tracked hours for q.
func (t *Tracker) Summarize(q Query) Summary {
	now := t.now()
	t.mu.Lock()
	cells := make([]Cell, 0, len(t.hours))
	for hour, byKey := range t.hours {
		for key, c := range byKey {
			cells = append(cells, Cell{Hour: hour, Provider: key.provider, Model: key.model, Client: key.client, Counters: *c})
		}
	}
	t.mu.Unlock()
	out := SummarizeCells(cells, q, now)
	out.Source = SourceMemory
	return out
}

// Cell is one hourly aggregate for a (provider, model, client) triple. It is
// the unit both the in-memory tracker and the ClickHouse adapter feed into
// SummarizeCells so the two sources answer with identical semantics.
type Cell struct {
	Hour     int64
	Provider string
	Model    string
	Client   string
	Counters
}

// SummarizeCells aggregates hourly cells for q as of now. Cells outside the
// current and previous windows are ignored, so callers may pass a superset.
func SummarizeCells(cells []Cell, q Query, now time.Time) Summary {
	from, to, prevFrom, prevTo, bucket := Range(q.Period, now, q.OffsetMinutes)
	out := Summary{Period: q.Period, From: from, To: to, PreviousFrom: prevFrom, PreviousTo: prevTo, Bucket: bucket}
	if out.Period == "" {
		out.Period = PeriodToday
	}

	bucketStart := func(hour int64) int64 {
		if bucket == "hour" {
			return hour
		}
		shifted := hour + int64(q.OffsetMinutes)*60
		day := shifted - ((shifted%86400)+86400)%86400
		return day - int64(q.OffsetMinutes)*60
	}
	fromHour := from.Truncate(time.Hour).Unix()
	prevFromHour := prevFrom.Truncate(time.Hour).Unix()

	models := map[string]*Share{}
	clients := map[string]*Share{}
	options := map[string]struct{}{}
	trend := map[int64]*TrendPoint{}
	modelTokens := map[string]int64{}

	for i := range cells {
		cell := &cells[i]
		hour := cell.Hour
		inCurrent := hour >= fromHour && hour < to.Unix()
		inPrevious := hour >= prevFromHour && hour < prevTo.Unix()
		if !inCurrent && !inPrevious {
			continue
		}
		{
			key := cellKey{provider: cell.Provider, model: cell.Model, client: cell.Client}
			c := &cell.Counters
			if inCurrent {
				options[key.client] = struct{}{}
			}
			if q.Client != "" && key.client != q.Client {
				continue
			}
			if inPrevious {
				out.Previous.add(c)
			}
			if !inCurrent {
				continue
			}
			out.Totals.add(c)
			m := models[key.model]
			if m == nil {
				m = &Share{Name: key.model}
				models[key.model] = m
			}
			m.Counters.add(c)
			cl := clients[key.client]
			if cl == nil {
				cl = &Share{Name: key.client}
				clients[key.client] = cl
			}
			cl.Counters.add(c)
			modelTokens[key.model] += c.TotalTokens
			start := bucketStart(hour)
			p := trend[start]
			if p == nil {
				p = newTrendPoint(start)
				trend[start] = p
			}
			p.Requests += c.Requests
			p.Failed += c.Failed
			p.Tokens[key.model] += c.TotalTokens
			p.Models[key.model] += c.TotalTokens
			p.Clients[key.client] += c.TotalTokens
		}
	}

	out.Models = sortShares(models)
	out.Clients = sortShares(clients)
	out.ClientOptions = make([]string, 0, len(options))
	for name := range options {
		out.ClientOptions = append(out.ClientOptions, name)
	}
	sort.Strings(out.ClientOptions)

	// Series: top models by tokens, the rest folded into "other".
	for _, m := range out.Models {
		if len(out.Series) < maxTrendSeries {
			out.Series = append(out.Series, m.Name)
		}
	}
	if len(out.Models) > maxTrendSeries {
		out.Series = append(out.Series, "other")
	}
	keep := map[string]bool{}
	for _, name := range out.Series {
		keep[name] = true
	}

	// Continuous buckets from `from` to `to`, zero-filled.
	step := int64(3600)
	if bucket == "day" {
		step = 86400
	}
	out.Trend = []TrendPoint{}
	loopStart := fromHour
	if bucket == "day" {
		loopStart = bucketStart(from.Unix())
	}
	for start := loopStart; start < to.Unix(); start += step {
		p := trend[start]
		if p == nil {
			p = newTrendPoint(start)
		}
		folded := map[string]int64{}
		for _, name := range out.Series {
			folded[name] = 0
		}
		for name, tokens := range p.Tokens {
			if keep[name] {
				folded[name] += tokens
			} else {
				folded["other"] += tokens
			}
		}
		p.Tokens = folded
		out.Trend = append(out.Trend, *p)
	}
	return out
}

func sortShares(in map[string]*Share) []Share {
	out := make([]Share, 0, len(in))
	for _, s := range in {
		out = append(out, *s)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].TotalTokens != out[j].TotalTokens {
			return out[i].TotalTokens > out[j].TotalTokens
		}
		if out[i].Requests != out[j].Requests {
			return out[i].Requests > out[j].Requests
		}
		return out[i].Name < out[j].Name
	})
	return out
}
