// Package quota implements the agentic-proxy quota store and poller: it keeps a
// per-credential snapshot of Claude and Codex usage windows (5-hour, 7-day,
// model-scoped), appends a time series of observations, and derives pooled
// remaining capacity, burn rate, and projections for the dashboard, the
// soonest-reset-first selector, and T3 Code.
package quota

import "time"

// Kind classifies a usage window the same way T3 Code does.
type Kind string

const (
	KindSession Kind = "session"
	KindWeekly  Kind = "weekly"
	KindMonthly Kind = "monthly"
	KindOther   Kind = "other"
)

// Source records where an observation came from.
type Source string

const (
	// SourceHeader marks a window derived from upstream rate-limit headers on a proxied response.
	SourceHeader Source = "header"
	// SourcePoll marks a window fetched from the provider's usage endpoint by the poller.
	SourcePoll Source = "poll"
)

// Well-known window IDs. Claude uses five_hour/seven_day (plus seven_day_<model>),
// Codex uses primary/secondary.
const (
	WindowClaudeFiveHour = "five_hour"
	WindowClaudeSevenDay = "seven_day"
	WindowCodexPrimary   = "primary"
	WindowCodexSecondary = "secondary"
)

// Window is one usage window observed for a credential.
type Window struct {
	ID            string    `json:"id"`
	Kind          Kind      `json:"kind"`
	Label         string    `json:"label,omitempty"`
	UsedPercent   float64   `json:"used_percent"`
	ResetsAt      time.Time `json:"resets_at,omitempty"`
	WindowSeconds int64     `json:"window_seconds,omitempty"`
	ObservedAt    time.Time `json:"observed_at"`
	Source        Source    `json:"source"`
	// Model is set for model-scoped windows (e.g. the Claude Opus/Fable 7-day bucket).
	Model string `json:"model,omitempty"`
}

// Remaining returns the unused share of the window in percent.
func (w Window) Remaining() float64 {
	r := 100 - w.UsedPercent
	if r < 0 {
		return 0
	}
	if r > 100 {
		return 100
	}
	return r
}

// Credits describes banked Codex rate-limit reset credits.
type Credits struct {
	Available     int       `json:"available"`
	NextCreditID  string    `json:"next_credit_id,omitempty"`
	NextExpiresAt time.Time `json:"next_expires_at,omitempty"`
	Balance       string    `json:"balance,omitempty"`
}

// AccountSnapshot is the latest known state of one credential.
type AccountSnapshot struct {
	AuthID       string    `json:"auth_id"`
	AuthIndex    string    `json:"auth_index"`
	Provider     string    `json:"provider"`
	Email        string    `json:"email,omitempty"`
	Nickname     string    `json:"nickname,omitempty"`
	Plan         string    `json:"plan,omitempty"`
	Disabled     bool      `json:"disabled"`
	Windows      []Window  `json:"windows"`
	Credits      *Credits  `json:"credits,omitempty"`
	ObservedAt   time.Time `json:"observed_at"`
	LastPolledAt time.Time `json:"last_polled_at,omitempty"`
	LastError    string    `json:"last_error,omitempty"`
}

// Window returns the window with the given ID.
func (s AccountSnapshot) Window(id string) (Window, bool) {
	for _, w := range s.Windows {
		if w.ID == id {
			return w, true
		}
	}
	return Window{}, false
}

// Sample is one point in a window's time series.
type Sample struct {
	At          time.Time `json:"at"`
	UsedPercent float64   `json:"used_percent"`
	ResetsAt    time.Time `json:"resets_at,omitempty"`
}
