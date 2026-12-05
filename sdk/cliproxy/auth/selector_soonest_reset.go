package auth

import (
	"context"
	"sort"
	"sync/atomic"
	"time"

	cliproxyexecutor "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/executor"
)

// ResetInfo describes the quota window that governs a credential for a model.
type ResetInfo struct {
	// Known reports whether any observation exists for the credential.
	Known bool
	// ResetAt is when the governing (weekly) window refills.
	ResetAt time.Time
	// Remaining is the smallest remaining percentage across the credential's applicable windows.
	Remaining float64
	// Exhausted marks a credential that should only be used when nothing else is available.
	Exhausted bool
	// WindowID names the governing window for diagnostics.
	WindowID string
}

// ResetOracle supplies quota window state to the SoonestResetFirstSelector.
// agentic-proxy's quota store implements it; the selector degrades to
// ID-ordered fill-first when no oracle is registered.
type ResetOracle interface {
	ResetInfo(authID, model string, now time.Time) ResetInfo
}

type resetOracleHolder struct {
	oracle ResetOracle
}

var globalResetOracle atomic.Pointer[resetOracleHolder]

// SetResetOracle installs the process-wide oracle used by selectors that were
// constructed without one. Passing nil clears it.
func SetResetOracle(oracle ResetOracle) {
	if oracle == nil {
		globalResetOracle.Store(nil)
		return
	}
	globalResetOracle.Store(&resetOracleHolder{oracle: oracle})
}

func currentResetOracle(override ResetOracle) ResetOracle {
	if override != nil {
		return override
	}
	if holder := globalResetOracle.Load(); holder != nil {
		return holder.oracle
	}
	return nil
}

// SoonestResetFirstSelector drains the credential whose governing quota window
// resets soonest, leaving credentials with days of runway untouched. It is
// meant to sit under SessionAffinitySelector so established sessions stay
// pinned and only new sessions follow the drain order.
//
// Ordering (after upstream availability filtering and Codex websocket
// preference):
//  1. credentials with known, non-exhausted windows, by earliest ResetAt,
//     then lowest Remaining, then ID;
//  2. credentials with no observations yet, by ID;
//  3. exhausted credentials, by earliest ResetAt, then ID.
type SoonestResetFirstSelector struct {
	// Oracle overrides the process-wide oracle when set.
	Oracle ResetOracle
}

// RankedAuth is one candidate in drain order with the data that ordered it.
type RankedAuth struct {
	Auth *Auth
	Info ResetInfo
	Tier int
}

// Pick implements Selector.
func (s *SoonestResetFirstSelector) Pick(ctx context.Context, provider, model string, opts cliproxyexecutor.Options, auths []*Auth) (*Auth, error) {
	if isAntigravityPromptCacheKeepalive(provider, auths, opts) {
		return nil, unboundKeepaliveError()
	}
	now := time.Now()
	available, err := getSelectorAvailableAuths(ctx, auths, provider, model, now)
	if err != nil {
		return nil, err
	}
	available = preferCodexWebsocketAuths(ctx, provider, available)
	ranked := RankSoonestReset(available, model, now, currentResetOracle(s.Oracle))
	if len(ranked) == 0 {
		return nil, &Error{Code: "auth_not_found", Message: "no auth candidates"}
	}
	return ranked[0].Auth, nil
}

// RankSoonestReset orders candidates in drain order. It is exported so the
// management API can explain the current plan.
func RankSoonestReset(auths []*Auth, model string, now time.Time, oracle ResetOracle) []RankedAuth {
	ranked := make([]RankedAuth, 0, len(auths))
	for _, auth := range auths {
		if auth == nil {
			continue
		}
		entry := RankedAuth{Auth: auth}
		if oracle != nil {
			entry.Info = oracle.ResetInfo(auth.ID, model, now)
		}
		switch {
		case entry.Info.Known && entry.Info.Exhausted:
			entry.Tier = 2
		case entry.Info.Known:
			entry.Tier = 0
		default:
			entry.Tier = 1
		}
		ranked = append(ranked, entry)
	}
	sort.SliceStable(ranked, func(i, j int) bool {
		a, b := ranked[i], ranked[j]
		if a.Tier != b.Tier {
			return a.Tier < b.Tier
		}
		if a.Tier != 1 {
			if !a.Info.ResetAt.Equal(b.Info.ResetAt) {
				if a.Info.ResetAt.IsZero() {
					return false
				}
				if b.Info.ResetAt.IsZero() {
					return true
				}
				return a.Info.ResetAt.Before(b.Info.ResetAt)
			}
			if a.Info.Remaining != b.Info.Remaining {
				return a.Info.Remaining < b.Info.Remaining
			}
		}
		return a.Auth.ID < b.Auth.ID
	})
	return ranked
}
