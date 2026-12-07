package quota

import (
	"context"
	"time"

	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
	log "github.com/sirupsen/logrus"
)

// ReconcileCooldown clears a credential's local quota cooldown when a fresh
// usage reading shows the upstream has headroom again. It runs after every
// successful poll (manual refresh or the periodic loop), so a plan upgrade, a
// window reset the hub mis-timed, or a stale backoff no longer needs the
// manual "clear cooldown" action. Returns true when a cooldown was cleared.
func (s *Service) ReconcileCooldown(ctx context.Context, authID string, snap AccountSnapshot) bool {
	manager := s.managerRef()
	if manager == nil {
		return false
	}
	live, ok := manager.GetByID(authID)
	if !ok || live == nil {
		return false
	}
	now := s.now()
	views := coreauth.CooldownSnapshotForAuth(live, now)
	if !hasQuotaCooldown(views, live) {
		return false
	}
	if !windowsShowHeadroom(snap.Windows, now, s.Headroom()) {
		return false
	}
	updated, models, errReset := manager.ResetQuota(ctx, authID)
	if errReset != nil {
		log.Warnf("quota: refresh showed headroom on %s but clearing the cooldown failed: %v", authID, errReset)
		return false
	}
	if updated == nil {
		return false
	}
	log.Infof("quota: cleared cooldown on %s after refresh showed headroom (%d model states reset)", authID, len(models))
	return true
}

// hasQuotaCooldown reports whether any live retry restriction on the auth is
// quota-shaped (credential quota, model quota, or a 429 backoff). Other
// restrictions, such as auth failures, are left alone.
func hasQuotaCooldown(views []coreauth.CooldownView, auth *coreauth.Auth) bool {
	for _, v := range views {
		if v.HTTPStatus == 429 || v.Reason == "credential_quota" || v.Reason == "quota" || v.Reason == "model_quota" {
			return true
		}
	}
	if auth != nil && auth.Quota.Exceeded {
		return true
	}
	return false
}

// windowsShowHeadroom is true when the reading has at least one window and
// every window either has remaining share above the routing headroom or has
// already passed its reset time.
func windowsShowHeadroom(windows []Window, now time.Time, headroom float64) bool {
	if len(windows) == 0 {
		return false
	}
	for _, w := range windows {
		if w.Remaining() > headroom {
			continue
		}
		if !w.ResetsAt.IsZero() && !w.ResetsAt.After(now) {
			continue
		}
		return false
	}
	return true
}
