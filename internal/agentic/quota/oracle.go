package quota

import (
	"strings"
	"time"

	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
)

const defaultHeadroomPercent = 5.0

// Headroom returns the remaining-percent threshold below which a credential is
// considered exhausted for routing purposes.
func (s *Service) Headroom() float64 {
	if s != nil && s.cfg != nil && s.cfg.Routing.Quota != nil && s.cfg.Routing.Quota.HeadroomPercent != nil {
		if v := *s.cfg.Routing.Quota.HeadroomPercent; v >= 0 && v < 100 {
			return v
		}
	}
	return defaultHeadroomPercent
}

// ResetInfo implements coreauth.ResetOracle. The governing window is the base
// weekly window (Claude seven_day, Codex secondary), advanced past stale reset
// timestamps. Remaining is the minimum across the applicable windows: the
// session window, the weekly window, and a model-scoped weekly window whose
// family matches the requested model.
func (s *Service) ResetInfo(authID, model string, now time.Time) coreauth.ResetInfo {
	snap, found, errLoad := s.store.Snapshot(authID)
	if errLoad != nil || !found || len(snap.Windows) == 0 {
		return coreauth.ResetInfo{}
	}
	return ResetInfoFromSnapshot(snap, model, now, s.Headroom())
}

// ResetInfoFromSnapshot derives the routing view of a snapshot.
func ResetInfoFromSnapshot(snap AccountSnapshot, model string, now time.Time, headroom float64) coreauth.ResetInfo {
	family := modelFamily(model)
	info := coreauth.ResetInfo{Remaining: 100}
	considered := 0
	for _, w := range snap.Windows {
		applicable := false
		switch {
		case w.Model == "":
			applicable = w.Kind == KindSession || w.Kind == KindWeekly || w.Kind == KindMonthly
		case family != "" && strings.EqualFold(w.Model, family):
			applicable = true
		}
		if !applicable {
			continue
		}
		considered++
		if w.Remaining() < info.Remaining {
			info.Remaining = w.Remaining()
		}
		isGoverning := w.Model == "" && (w.Kind == KindWeekly || w.Kind == KindMonthly)
		if isGoverning && (info.WindowID == "" || w.Kind == KindWeekly && info.WindowID != WindowClaudeSevenDay && info.WindowID != WindowCodexSecondary) {
			info.WindowID = w.ID
			info.ResetAt = advanceReset(w.ResetsAt, w.WindowSeconds, now)
		}
	}
	if considered == 0 {
		return coreauth.ResetInfo{}
	}
	info.Known = true
	if info.WindowID == "" {
		// No weekly window observed (e.g. only a session window): fall back to the
		// soonest reset among applicable windows so ordering is still meaningful.
		for _, w := range snap.Windows {
			if w.Model != "" && !strings.EqualFold(w.Model, family) {
				continue
			}
			reset := advanceReset(w.ResetsAt, w.WindowSeconds, now)
			if reset.IsZero() {
				continue
			}
			if info.ResetAt.IsZero() || reset.Before(info.ResetAt) {
				info.ResetAt = reset
				info.WindowID = w.ID
			}
		}
	}
	info.Exhausted = info.Remaining < headroom
	return info
}

// advanceReset rolls a reset timestamp forward by whole window periods until it is in the future.
func advanceReset(resetAt time.Time, windowSeconds int64, now time.Time) time.Time {
	if resetAt.IsZero() || resetAt.After(now) {
		return resetAt
	}
	if windowSeconds <= 0 {
		return time.Time{}
	}
	period := time.Duration(windowSeconds) * time.Second
	for !resetAt.After(now) {
		resetAt = resetAt.Add(period)
	}
	return resetAt
}

// modelFamily extracts the family token used by Anthropic's model-scoped limits.
func modelFamily(model string) string {
	lower := strings.ToLower(strings.TrimSpace(model))
	for _, family := range []string{"fable", "mythos", "opus", "sonnet", "haiku"} {
		if strings.Contains(lower, family) {
			return family
		}
	}
	return ""
}
