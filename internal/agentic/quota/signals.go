package quota

import (
	"net/http"
	"strconv"
	"strings"
	"time"
)

const (
	claudeUnifiedPrefix = "anthropic-ratelimit-unified-"
	codexPrefix         = "x-codex-"
	fiveHours           = int64(5 * 60 * 60)
	sevenDays           = int64(7 * 24 * 60 * 60)
	thirtyDays          = int64(30 * 24 * 60 * 60)
)

// WindowsFromSignals converts the bounded header snapshot CLIProxyAPI keeps on
// each credential (Auth.Quota.Signals) into windows. It accepts either the
// raw map or an http.Header; keys are matched case-insensitively.
func WindowsFromSignals(provider string, signals map[string]string, observedAt time.Time) []Window {
	if len(signals) == 0 {
		return nil
	}
	lower := make(map[string]string, len(signals))
	for k, v := range signals {
		lower[strings.ToLower(strings.TrimSpace(k))] = strings.TrimSpace(v)
	}
	switch strings.ToLower(strings.TrimSpace(provider)) {
	case "claude":
		return claudeWindowsFromSignals(lower, observedAt)
	case "codex":
		return codexWindowsFromSignals(lower, observedAt)
	default:
		return nil
	}
}

// WindowsFromHeaders is WindowsFromSignals for an http.Header.
func WindowsFromHeaders(provider string, headers http.Header, observedAt time.Time) []Window {
	if len(headers) == 0 {
		return nil
	}
	signals := make(map[string]string, len(headers))
	for k, vs := range headers {
		if len(vs) == 0 {
			continue
		}
		signals[k] = vs[len(vs)-1]
	}
	return WindowsFromSignals(provider, signals, observedAt)
}

// claudeWindowsFromSignals parses anthropic-ratelimit-unified-<window>-{utilization,reset,status}.
// Window names are 5h, 7d, 7d_<family> (model-scoped), and 7d_oi. Utilization is 0..1.
func claudeWindowsFromSignals(lower map[string]string, observedAt time.Time) []Window {
	type acc struct {
		util   string
		reset  string
		status string
	}
	byWindow := map[string]*acc{}
	for key, value := range lower {
		rest, ok := strings.CutPrefix(key, claudeUnifiedPrefix)
		if !ok {
			continue
		}
		idx := strings.LastIndex(rest, "-")
		if idx <= 0 {
			continue
		}
		name, field := rest[:idx], rest[idx+1:]
		if name == "overage" || name == "representative" || strings.Contains(name, "-") {
			continue
		}
		entry := byWindow[name]
		if entry == nil {
			entry = &acc{}
			byWindow[name] = entry
		}
		switch field {
		case "utilization":
			entry.util = value
		case "reset":
			entry.reset = value
		case "status":
			entry.status = value
		}
	}
	windows := make([]Window, 0, len(byWindow))
	for name, entry := range byWindow {
		if entry.util == "" && entry.reset == "" {
			continue
		}
		w := Window{ObservedAt: observedAt, Source: SourceHeader}
		switch {
		case name == "5h":
			w.ID, w.Kind, w.WindowSeconds, w.Label = WindowClaudeFiveHour, KindSession, fiveHours, "5-hour"
		case name == "7d":
			w.ID, w.Kind, w.WindowSeconds, w.Label = WindowClaudeSevenDay, KindWeekly, sevenDays, "7-day"
		case strings.HasPrefix(name, "7d_"):
			family := strings.TrimPrefix(name, "7d_")
			w.ID, w.Kind, w.WindowSeconds = WindowClaudeSevenDay+"_"+family, KindWeekly, sevenDays
			w.Label = "7-day " + family
			w.Model = family
		default:
			w.ID, w.Kind, w.Label = name, KindOther, name
		}
		if entry.util != "" {
			if u, errParse := strconv.ParseFloat(entry.util, 64); errParse == nil {
				w.UsedPercent = clampPercent(u * 100)
			}
		} else if strings.EqualFold(entry.status, "rejected") {
			w.UsedPercent = 100
		}
		if entry.reset != "" {
			if epoch, errParse := strconv.ParseInt(entry.reset, 10, 64); errParse == nil && epoch > 0 {
				w.ResetsAt = time.Unix(epoch, 0).UTC()
			}
		}
		windows = append(windows, w)
	}
	sortWindows(windows)
	return windows
}

// codexWindowsFromSignals parses x-codex-{primary,secondary}-{used-percent,window-minutes,reset-at,reset-after-seconds}.
func codexWindowsFromSignals(lower map[string]string, observedAt time.Time) []Window {
	windows := make([]Window, 0, 2)
	for _, name := range []string{WindowCodexPrimary, WindowCodexSecondary} {
		prefix := codexPrefix + name + "-"
		used, hasUsed := lower[prefix+"used-percent"]
		if !hasUsed {
			continue
		}
		w := Window{ID: name, ObservedAt: observedAt, Source: SourceHeader}
		if u, errParse := strconv.ParseFloat(used, 64); errParse == nil {
			w.UsedPercent = clampPercent(u)
		}
		if minutes, errParse := strconv.ParseInt(lower[prefix+"window-minutes"], 10, 64); errParse == nil && minutes > 0 {
			w.WindowSeconds = minutes * 60
		}
		if epoch, errParse := strconv.ParseInt(lower[prefix+"reset-at"], 10, 64); errParse == nil && epoch > 0 {
			w.ResetsAt = time.Unix(epoch, 0).UTC()
		} else if after, errParse := strconv.ParseInt(lower[prefix+"reset-after-seconds"], 10, 64); errParse == nil && after > 0 {
			w.ResetsAt = observedAt.Add(time.Duration(after) * time.Second).UTC()
		}
		finishCodexWindow(&w, name)
		windows = append(windows, w)
	}
	return windows
}

// finishCodexWindow fills kind, label, and default duration for a Codex window.
func finishCodexWindow(w *Window, name string) {
	if w.WindowSeconds == 0 {
		if name == WindowCodexPrimary {
			w.WindowSeconds = fiveHours
		} else {
			w.WindowSeconds = sevenDays
		}
	}
	w.Kind = kindForSeconds(w.WindowSeconds)
	switch w.Kind {
	case KindSession:
		w.Label = "5-hour"
	case KindWeekly:
		w.Label = "7-day"
	case KindMonthly:
		w.Label = "Monthly"
	default:
		w.Label = name
	}
}

func kindForSeconds(seconds int64) Kind {
	switch {
	case seconds >= thirtyDays:
		return KindMonthly
	case seconds >= sevenDays:
		return KindWeekly
	case seconds > 0:
		return KindSession
	default:
		return KindOther
	}
}

func clampPercent(v float64) float64 {
	if v < 0 || v != v {
		return 0
	}
	if v > 100 {
		return 100
	}
	return v
}

// sortWindows orders windows deterministically: session first, then weekly base, then scoped.
func sortWindows(windows []Window) {
	rank := func(w Window) int {
		switch {
		case w.Kind == KindSession:
			return 0
		case w.Kind == KindWeekly && w.Model == "":
			return 1
		case w.Kind == KindWeekly:
			return 2
		default:
			return 3
		}
	}
	for i := 1; i < len(windows); i++ {
		for j := i; j > 0; j-- {
			a, b := windows[j-1], windows[j]
			if rank(a) > rank(b) || (rank(a) == rank(b) && a.ID > b.ID) {
				windows[j-1], windows[j] = b, a
			} else {
				break
			}
		}
	}
}
