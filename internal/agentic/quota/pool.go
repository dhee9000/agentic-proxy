package quota

import (
	"math"
	"sort"
	"strings"
	"time"
)

// PoolOptions selects what the pooled view aggregates.
type PoolOptions struct {
	Provider string
	// Kind picks the governing window per account: weekly (default) or session.
	Kind Kind
	From time.Time
	To   time.Time
	Step time.Duration
	Now  time.Time
	// Lookback is the window used to estimate burn rate. Default 3h.
	Lookback time.Duration
	// BurnMultiplier scales projected burn ("Future usage" dropdown). Default 1.
	BurnMultiplier float64
	// PlanWeights scales an account's share of capacity by plan type.
	PlanWeights map[string]float64
	// IncludeAccounts attaches per-account series for the overlay.
	IncludeAccounts bool
}

// Point is one value in a pooled series.
type Point struct {
	At        time.Time `json:"at"`
	Remaining float64   `json:"remaining"`
}

// Refill marks a quota reset that added capacity back to the pool.
type Refill struct {
	At        time.Time `json:"at"`
	Amount    float64   `json:"amount"`
	AuthID    string    `json:"auth_id"`
	Projected bool      `json:"projected"`
}

// AccountSeries is one account's contribution to the pool.
type AccountSeries struct {
	AuthID       string     `json:"auth_id"`
	Nickname     string     `json:"nickname,omitempty"`
	Email        string     `json:"email,omitempty"`
	Plan         string     `json:"plan,omitempty"`
	Weight       float64    `json:"weight"`
	WindowID     string     `json:"window_id"`
	Remaining    float64    `json:"remaining"`
	ResetsAt     *time.Time `json:"resets_at,omitempty"`
	BurnPerHour  float64    `json:"burn_per_hour"`
	EmptyAt      *time.Time `json:"empty_at,omitempty"`
	LastObserved time.Time  `json:"last_observed"`
	Recorded     []Point    `json:"recorded,omitempty"`
	Projected    []Point    `json:"projected,omitempty"`
}

// KPIs summarises the pool for the dashboard header.
type KPIs struct {
	PoolEmptyAt   *time.Time `json:"pool_empty_at,omitempty"`
	FirstEmptyAt  *time.Time `json:"first_empty_at,omitempty"`
	FirstEmptyID  string     `json:"first_empty_auth_id,omitempty"`
	NextResetAt   *time.Time `json:"next_reset_at,omitempty"`
	NextResetID   string     `json:"next_reset_auth_id,omitempty"`
	NextResetGain float64    `json:"next_reset_gain"`
	BurnPerHour   float64    `json:"burn_per_hour"`
}

// PoolResult is the pooled view for one provider.
type PoolResult struct {
	Provider  string          `json:"provider"`
	Kind      Kind            `json:"kind"`
	Now       time.Time       `json:"now"`
	From      time.Time       `json:"from"`
	To        time.Time       `json:"to"`
	Step      string          `json:"step"`
	Lookback  string          `json:"lookback"`
	Capacity  float64         `json:"capacity"`
	Remaining float64         `json:"remaining"`
	Accounts  int             `json:"account_count"`
	Recorded  []Point         `json:"recorded"`
	Projected []Point         `json:"projected"`
	Refills   []Refill        `json:"refills"`
	KPIs      KPIs            `json:"kpis"`
	Series    []AccountSeries `json:"accounts,omitempty"`
}

// SampleSource returns samples for a window of a credential.
type SampleSource func(authID, windowID string, from, to time.Time) ([]Sample, error)

// GoverningWindow picks the window that represents an account for the given kind.
func GoverningWindow(snap AccountSnapshot, kind Kind) (Window, bool) {
	preferred := map[Kind][]string{
		KindSession: {WindowClaudeFiveHour, WindowCodexPrimary},
		KindWeekly:  {WindowClaudeSevenDay, WindowCodexSecondary},
	}[kind]
	for _, id := range preferred {
		if w, ok := snap.Window(id); ok {
			return w, true
		}
	}
	for _, w := range snap.Windows {
		if w.Kind == kind && w.Model == "" {
			return w, true
		}
	}
	return Window{}, false
}

// BuildPool computes the pooled series and projections.
func BuildPool(snaps []AccountSnapshot, samples SampleSource, opts PoolOptions) (PoolResult, error) {
	opts = normalizePoolOptions(opts)
	result := PoolResult{
		Provider: opts.Provider, Kind: opts.Kind, Now: opts.Now, From: opts.From, To: opts.To,
		Step: opts.Step.String(), Lookback: opts.Lookback.String(),
		Recorded: []Point{}, Projected: []Point{}, Refills: []Refill{},
	}
	var accounts []AccountSeries
	for _, snap := range snaps {
		if !strings.EqualFold(snap.Provider, opts.Provider) || snap.Disabled {
			continue
		}
		window, ok := GoverningWindow(snap, opts.Kind)
		if !ok {
			continue
		}
		weight := planWeight(opts.PlanWeights, snap.Plan)
		series := AccountSeries{
			AuthID: snap.AuthID, Nickname: snap.Nickname, Email: snap.Email, Plan: snap.Plan,
			Weight: weight, WindowID: window.ID, Remaining: window.Remaining(), LastObserved: window.ObservedAt,
		}
		if !window.ResetsAt.IsZero() {
			t := window.ResetsAt
			series.ResetsAt = &t
		}
		lookbackStart := opts.Now.Add(-opts.Lookback)
		historyStart := opts.From
		if lookbackStart.Before(historyStart) {
			historyStart = lookbackStart
		}
		if window.WindowSeconds > 0 {
			historyStart = historyStart.Add(-time.Duration(window.WindowSeconds) * time.Second)
		}
		var hist []Sample
		if samples != nil {
			var errSamples error
			hist, errSamples = samples(snap.AuthID, window.ID, historyStart, opts.Now)
			if errSamples != nil {
				return result, errSamples
			}
		}
		// Make sure the latest observation is represented even if sampling suppressed it.
		if len(hist) == 0 || hist[len(hist)-1].At.Before(window.ObservedAt) {
			hist = append(hist, Sample{At: window.ObservedAt, UsedPercent: window.UsedPercent, ResetsAt: window.ResetsAt})
		}
		series.BurnPerHour = burnPerHour(hist, lookbackStart, opts.Now)
		result.Refills = append(result.Refills, recordedRefills(hist, opts.From, weight, snap.AuthID)...)
		series.Recorded = recordedSeries(hist, opts.From, minTime(opts.Now, opts.To), opts.Step)
		projected, refills, emptyAt := projectAccount(window, series.BurnPerHour*opts.BurnMultiplier, opts.Now, opts.To, opts.Step)
		series.Projected = projected
		series.EmptyAt = emptyAt
		for i := range refills {
			refills[i].Amount *= weight
			refills[i].AuthID = snap.AuthID
		}
		result.Refills = append(result.Refills, refills...)
		accounts = append(accounts, series)
	}
	result.Accounts = len(accounts)
	for _, acct := range accounts {
		result.Capacity += 100 * acct.Weight
		result.Remaining += acct.Remaining * acct.Weight
		result.KPIs.BurnPerHour += acct.BurnPerHour * acct.Weight * opts.BurnMultiplier
	}
	result.Recorded = sumSeries(accounts, func(a AccountSeries) []Point { return a.Recorded })
	result.Projected = sumSeries(accounts, func(a AccountSeries) []Point { return a.Projected })
	if len(result.Projected) == 0 || !result.Projected[0].At.Equal(opts.Now) {
		result.Projected = append([]Point{{At: opts.Now, Remaining: round2(result.Remaining)}}, result.Projected...)
	}
	if result.Capacity > 0 {
		for _, p := range result.Projected {
			if p.Remaining <= 0.5 {
				t := p.At
				result.KPIs.PoolEmptyAt = &t
				break
			}
		}
	}
	for _, acct := range accounts {
		if acct.EmptyAt != nil && (result.KPIs.FirstEmptyAt == nil || acct.EmptyAt.Before(*result.KPIs.FirstEmptyAt)) {
			t := *acct.EmptyAt
			result.KPIs.FirstEmptyAt = &t
			result.KPIs.FirstEmptyID = acct.AuthID
		}
	}
	for _, refill := range result.Refills {
		if !refill.Projected || !refill.At.After(opts.Now) {
			continue
		}
		if result.KPIs.NextResetAt == nil || refill.At.Before(*result.KPIs.NextResetAt) {
			t := refill.At
			result.KPIs.NextResetAt = &t
			result.KPIs.NextResetID = refill.AuthID
			result.KPIs.NextResetGain = refill.Amount
		}
	}
	sort.Slice(result.Refills, func(i, j int) bool { return result.Refills[i].At.Before(result.Refills[j].At) })
	result.Remaining = round2(result.Remaining)
	result.KPIs.BurnPerHour = round2(result.KPIs.BurnPerHour)
	result.KPIs.NextResetGain = round2(result.KPIs.NextResetGain)
	if opts.IncludeAccounts {
		result.Series = accounts
	}
	return result, nil
}

func normalizePoolOptions(opts PoolOptions) PoolOptions {
	if opts.Now.IsZero() {
		opts.Now = time.Now().UTC()
	}
	opts.Now = opts.Now.UTC()
	if opts.Kind == "" {
		opts.Kind = KindWeekly
	}
	if opts.Step <= 0 {
		opts.Step = 15 * time.Minute
	}
	if opts.Lookback <= 0 {
		opts.Lookback = 3 * time.Hour
	}
	if opts.BurnMultiplier <= 0 {
		opts.BurnMultiplier = 1
	}
	if opts.From.IsZero() {
		opts.From = opts.Now.Add(-7 * 24 * time.Hour)
	}
	if opts.To.IsZero() || !opts.To.After(opts.From) {
		opts.To = opts.Now.Add(7 * 24 * time.Hour)
	}
	opts.From, opts.To = opts.From.UTC(), opts.To.UTC()
	if maxPoints := 4000; int(opts.To.Sub(opts.From)/opts.Step) > maxPoints {
		opts.Step = opts.To.Sub(opts.From) / time.Duration(maxPoints)
	}
	return opts
}

func planWeight(weights map[string]float64, plan string) float64 {
	if len(weights) == 0 {
		return 1
	}
	key := strings.ToLower(strings.TrimSpace(plan))
	if w, ok := weights[key]; ok && w > 0 {
		return w
	}
	if w, ok := weights["default"]; ok && w > 0 {
		return w
	}
	return 1
}

// usedAt returns the used percent carried forward from the last sample at or before t.
func usedAt(hist []Sample, t time.Time) (float64, bool) {
	if len(hist) == 0 {
		return 0, false
	}
	idx := sort.Search(len(hist), func(i int) bool { return hist[i].At.After(t) }) - 1
	if idx < 0 {
		// Carry the first observation backward so the chart starts flat.
		return hist[0].UsedPercent, true
	}
	return hist[idx].UsedPercent, true
}

func recordedSeries(hist []Sample, from, to time.Time, step time.Duration) []Point {
	var points []Point
	for t := from; !t.After(to); t = t.Add(step) {
		used, ok := usedAt(hist, t)
		if !ok {
			continue
		}
		points = append(points, Point{At: t, Remaining: round2(100 - used)})
	}
	return points
}

func recordedRefills(hist []Sample, from time.Time, weight float64, authID string) []Refill {
	var refills []Refill
	for i := 1; i < len(hist); i++ {
		if hist[i].At.Before(from) {
			continue
		}
		drop := hist[i-1].UsedPercent - hist[i].UsedPercent
		if drop > 2 {
			refills = append(refills, Refill{At: hist[i].At, Amount: round2(drop * weight), AuthID: authID})
		}
	}
	return refills
}

// burnPerHour sums used-percent increases inside [start, now] and normalises per hour.
func burnPerHour(hist []Sample, start, now time.Time) float64 {
	if len(hist) < 2 || !now.After(start) {
		return 0
	}
	var consumed float64
	prevUsed, havePrev := usedAt(hist, start)
	for _, s := range hist {
		if !s.At.After(start) || s.At.After(now) {
			continue
		}
		if havePrev {
			if delta := s.UsedPercent - prevUsed; delta > 0 {
				consumed += delta
			}
		}
		prevUsed, havePrev = s.UsedPercent, true
	}
	return round2(consumed / now.Sub(start).Hours())
}

// projectAccount walks forward from now, draining at burn %/h and refilling at each reset.
func projectAccount(window Window, burn float64, now, to time.Time, step time.Duration) ([]Point, []Refill, *time.Time) {
	remaining := window.Remaining()
	resetAt := window.ResetsAt
	period := time.Duration(window.WindowSeconds) * time.Second
	if !resetAt.IsZero() && !resetAt.After(now) {
		if period > 0 {
			for !resetAt.After(now) {
				resetAt = resetAt.Add(period)
			}
		} else {
			resetAt = time.Time{}
		}
	}
	points := []Point{{At: now, Remaining: round2(remaining)}}
	var refills []Refill
	var emptyAt *time.Time
	prev := now
	for t := now.Add(step); !t.After(to); t = t.Add(step) {
		hours := t.Sub(prev).Hours()
		if !resetAt.IsZero() && !resetAt.After(t) && resetAt.After(prev) {
			// Drain until the reset, refill, then drain the remainder of the step.
			before := math.Max(0, remaining-burn*resetAt.Sub(prev).Hours())
			if emptyAt == nil && before <= 0 && burn > 0 {
				e := prev.Add(time.Duration(remaining / burn * float64(time.Hour)))
				emptyAt = &e
			}
			refills = append(refills, Refill{At: resetAt, Amount: round2(100 - before), Projected: true})
			remaining = math.Max(0, 100-burn*t.Sub(resetAt).Hours())
			if period > 0 {
				resetAt = resetAt.Add(period)
			} else {
				resetAt = time.Time{}
			}
		} else {
			next := remaining - burn*hours
			if next <= 0 && remaining > 0 && burn > 0 && emptyAt == nil {
				e := prev.Add(time.Duration(remaining / burn * float64(time.Hour)))
				emptyAt = &e
			}
			remaining = math.Max(0, next)
		}
		points = append(points, Point{At: t, Remaining: round2(remaining)})
		prev = t
	}
	return points, refills, emptyAt
}

func sumSeries(accounts []AccountSeries, pick func(AccountSeries) []Point) []Point {
	totals := map[int64]float64{}
	for _, acct := range accounts {
		for _, p := range pick(acct) {
			totals[p.At.Unix()] += p.Remaining * acct.Weight
		}
	}
	keys := make([]int64, 0, len(totals))
	for k := range totals {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool { return keys[i] < keys[j] })
	out := make([]Point, 0, len(keys))
	for _, k := range keys {
		out = append(out, Point{At: time.Unix(k, 0).UTC(), Remaining: round2(totals[k])})
	}
	return out
}

func minTime(a, b time.Time) time.Time {
	if a.Before(b) {
		return a
	}
	return b
}

func round2(v float64) float64 {
	return math.Round(v*100) / 100
}
