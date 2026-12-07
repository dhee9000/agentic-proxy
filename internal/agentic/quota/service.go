package quota

import (
	"context"
	"errors"
	"fmt"
	"math/rand"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"time"

	codexauth "github.com/router-for-me/CLIProxyAPI/v8/internal/auth/codex"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	internallogging "github.com/router-for-me/CLIProxyAPI/v8/internal/logging"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
	"github.com/router-for-me/CLIProxyAPI/v8/sdk/proxyutil"
	log "github.com/sirupsen/logrus"
)

const (
	defaultPollInterval  = 3 * time.Minute
	defaultRetentionDays = 90
	pollConcurrency      = 4
	// pollTimeout bounds one usage probe. This is a hub-initiated management
	// probe, not proxied client traffic, so a deadline is appropriate.
	pollTimeout = 30 * time.Second
)

// Service owns the store, the header observer hook, and the usage poller.
type Service struct {
	cfg          *config.Config
	store        Store
	fetcher      *UsageFetcher
	interval     time.Duration
	retention    time.Duration
	planWeights  map[string]float64
	mu           sync.RWMutex
	manager      *coreauth.Manager
	unhook       func()
	clients      map[string]*http.Client
	clientsMu    sync.Mutex
	inFlight     map[string]struct{}
	inFlightMu   sync.Mutex
	now          func() time.Time
	pollDisabled bool
	// verifyAfter is how long after a 429 the credential is re-polled so a
	// cooldown that no longer matches upstream (plan upgrade, early reset)
	// clears itself. verifiedAt debounces that per credential.
	verifyAfter time.Duration
	verifiedAt  map[string]time.Time
	verifiedMu  sync.Mutex
}

// Enabled reports whether the quota subsystem is on for this config.
func Enabled(cfg *config.Config) bool {
	if cfg == nil {
		return false
	}
	q := cfg.Routing.Quota
	if q == nil || q.Enabled == nil {
		return true
	}
	return *q.Enabled
}

// DBPath resolves the bbolt file location.
func DBPath(cfg *config.Config) string {
	if cfg != nil && cfg.Routing.Quota != nil && strings.TrimSpace(cfg.Routing.Quota.DBPath) != "" {
		return cfg.Routing.Quota.DBPath
	}
	dir := "auths"
	if cfg != nil && strings.TrimSpace(cfg.AuthDir) != "" {
		dir = cfg.AuthDir
	}
	return filepath.Join(dir, "agentic-quota.db")
}

// New opens the store and prepares the service. Bind must be called before Start.
func New(cfg *config.Config) (*Service, error) {
	store, errOpen := OpenBolt(DBPath(cfg))
	if errOpen != nil {
		return nil, errOpen
	}
	return NewWithStore(cfg, store), nil
}

// NewWithStore builds a service on an existing store (used by tests).
func NewWithStore(cfg *config.Config, store Store) *Service {
	s := &Service{
		cfg:         cfg,
		store:       store,
		fetcher:     &UsageFetcher{},
		interval:    defaultPollInterval,
		retention:   time.Duration(defaultRetentionDays) * 24 * time.Hour,
		clients:     map[string]*http.Client{},
		inFlight:    map[string]struct{}{},
		verifyAfter: 10 * time.Second,
		verifiedAt:  map[string]time.Time{},
		now:         func() time.Time { return time.Now().UTC() },
	}
	if cfg != nil && cfg.Routing.Quota != nil {
		q := cfg.Routing.Quota
		if d, errParse := time.ParseDuration(strings.TrimSpace(q.PollInterval)); errParse == nil && d >= 30*time.Second {
			s.interval = d
		}
		if q.RetentionDays > 0 {
			s.retention = time.Duration(q.RetentionDays) * 24 * time.Hour
		}
		if len(q.PlanWeights) > 0 {
			s.planWeights = make(map[string]float64, len(q.PlanWeights))
			for k, v := range q.PlanWeights {
				s.planWeights[strings.ToLower(strings.TrimSpace(k))] = v
			}
		}
	}
	return s
}

// Store exposes the underlying store.
func (s *Service) Store() Store { return s.store }

// PlanWeights returns configured plan weights.
func (s *Service) PlanWeights() map[string]float64 { return s.planWeights }

// Bind attaches the service to the auth manager and installs the result hook.
func (s *Service) Bind(manager *coreauth.Manager) {
	if s == nil || manager == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.unhook != nil {
		s.unhook()
	}
	s.manager = manager
	s.unhook = manager.AddHook(&resultHook{svc: s})
}

func (s *Service) managerRef() *coreauth.Manager {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.manager
}

// Start runs the poll and prune loops until ctx is cancelled.
func (s *Service) Start(ctx context.Context) {
	if s == nil {
		return
	}
	go s.pollLoop(ctx)
	go s.pruneLoop(ctx)
}

// Close releases the hook and the store.
func (s *Service) Close() error {
	if s == nil {
		return nil
	}
	s.mu.Lock()
	if s.unhook != nil {
		s.unhook()
		s.unhook = nil
	}
	s.mu.Unlock()
	return s.store.Close()
}

func (s *Service) pollLoop(ctx context.Context) {
	// Initial poll shortly after start so the dashboard has data immediately.
	timer := time.NewTimer(5 * time.Second)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		s.PollAll(ctx)
		jitter := time.Duration(rand.Int63n(int64(s.interval / 10)))
		timer.Reset(s.interval + jitter)
	}
}

func (s *Service) pruneLoop(ctx context.Context) {
	ticker := time.NewTicker(6 * time.Hour)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if errPrune := s.store.Prune(s.now().Add(-s.retention)); errPrune != nil {
				log.Warnf("agentic quota: prune failed: %v", errPrune)
			}
		}
	}
}

// Pollable reports whether a credential is one the poller knows how to probe.
func Pollable(auth *coreauth.Auth) bool {
	if auth == nil || auth.Disabled {
		return false
	}
	switch strings.ToLower(strings.TrimSpace(auth.Provider)) {
	case "claude", "codex":
		return true
	}
	return false
}

// PollAll probes every pollable credential with bounded concurrency.
func (s *Service) PollAll(ctx context.Context) {
	manager := s.managerRef()
	if manager == nil || s.pollDisabled {
		return
	}
	auths := manager.List()
	sem := make(chan struct{}, pollConcurrency)
	var wg sync.WaitGroup
	for _, auth := range auths {
		if !Pollable(auth) {
			continue
		}
		wg.Add(1)
		sem <- struct{}{}
		go func(a *coreauth.Auth) {
			defer wg.Done()
			defer func() { <-sem }()
			if errPoll := s.PollAuth(ctx, a); errPoll != nil {
				log.Debugf("agentic quota: poll %s: %v", a.ID, errPoll)
			}
		}(auth)
	}
	wg.Wait()
}

// PollAuth probes one credential's usage endpoint and stores the result.
func (s *Service) PollAuth(ctx context.Context, auth *coreauth.Auth) error {
	if !Pollable(auth) {
		return fmt.Errorf("credential %s is not pollable", auth.ID)
	}
	s.inFlightMu.Lock()
	if _, busy := s.inFlight[auth.ID]; busy {
		s.inFlightMu.Unlock()
		return nil
	}
	s.inFlight[auth.ID] = struct{}{}
	s.inFlightMu.Unlock()
	defer func() {
		s.inFlightMu.Lock()
		delete(s.inFlight, auth.ID)
		s.inFlightMu.Unlock()
	}()

	token := bearerToken(auth)
	now := s.now()
	snap := s.baseSnapshot(auth)
	if token == "" {
		snap.LastError = "no access token"
		snap.LastPolledAt = now
		return s.store.PutSnapshot(snap)
	}
	pollCtx, cancel := context.WithTimeout(ctx, pollTimeout)
	defer cancel()
	fetcher := &UsageFetcher{Client: s.clientFor(auth)}
	var result FetchResult
	var errFetch error
	switch strings.ToLower(strings.TrimSpace(auth.Provider)) {
	case "claude":
		result, errFetch = fetcher.FetchClaude(pollCtx, token, now)
	case "codex":
		accountID, plan := codexClaims(auth)
		result, errFetch = fetcher.FetchCodex(pollCtx, token, accountID, now)
		if errFetch == nil && result.Plan == "" {
			result.Plan = plan
		}
	}
	snap.LastPolledAt = now
	if errFetch != nil {
		snap.LastError = errFetch.Error()
		if errPut := s.store.PutSnapshot(snap); errPut != nil {
			return errors.Join(errFetch, errPut)
		}
		return errFetch
	}
	snap.LastError = ""
	snap.ObservedAt = now
	snap.Windows = result.Windows
	if result.Plan != "" {
		snap.Plan = result.Plan
	}
	if result.Credits != nil {
		snap.Credits = result.Credits
	}
	if errPut := s.store.PutSnapshot(snap); errPut != nil {
		return errPut
	}
	s.ReconcileCooldown(ctx, auth.ID, snap)
	return nil
}

// Observe folds rate-limit headers from a proxied response into the store.
func (s *Service) Observe(authID string, headers http.Header, signals map[string]string) {
	manager := s.managerRef()
	if manager == nil {
		return
	}
	auth, ok := manager.GetByID(authID)
	if !ok || auth == nil {
		return
	}
	now := s.now()
	windows := WindowsFromHeaders(auth.Provider, headers, now)
	if len(windows) == 0 {
		windows = WindowsFromSignals(auth.Provider, signals, now)
	}
	if len(windows) == 0 {
		return
	}
	snap := s.baseSnapshot(auth)
	snap.ObservedAt = now
	snap.Windows = mergeWindows(snap.Windows, windows)
	if errPut := s.store.PutSnapshot(snap); errPut != nil {
		log.Warnf("agentic quota: store observation for %s: %v", authID, errPut)
	}
}

// baseSnapshot loads the stored snapshot (if any) and refreshes identity fields from the live auth.
func (s *Service) baseSnapshot(auth *coreauth.Auth) AccountSnapshot {
	auth.EnsureIndex()
	snap, found, errLoad := s.store.Snapshot(auth.ID)
	if errLoad != nil {
		log.Warnf("agentic quota: load snapshot %s: %v", auth.ID, errLoad)
	}
	if !found {
		snap = AccountSnapshot{AuthID: auth.ID}
	}
	snap.AuthIndex = auth.Index
	snap.Provider = strings.ToLower(strings.TrimSpace(auth.Provider))
	snap.Disabled = auth.Disabled
	if email := authEmail(auth); email != "" {
		snap.Email = email
	}
	if auth.Attributes != nil {
		if note := strings.TrimSpace(auth.Attributes["note"]); note != "" {
			snap.Nickname = note
		}
	}
	if snap.Plan == "" && snap.Provider == "codex" {
		_, snap.Plan = codexClaims(auth)
	}
	if snap.Windows == nil {
		snap.Windows = []Window{}
	}
	return snap
}

// Accounts returns stored snapshots refreshed with live manager state.
func (s *Service) Accounts() ([]AccountSnapshot, error) {
	snaps, errList := s.store.Snapshots()
	if errList != nil {
		return nil, errList
	}
	manager := s.managerRef()
	live := map[string]*coreauth.Auth{}
	if manager != nil {
		for _, auth := range manager.List() {
			live[auth.ID] = auth
		}
	}
	out := make([]AccountSnapshot, 0, len(snaps))
	for _, snap := range snaps {
		auth, ok := live[snap.AuthID]
		if !ok {
			if manager != nil {
				// Credential was removed; drop stale state.
				continue
			}
		} else {
			snap.Disabled = auth.Disabled
			if email := authEmail(auth); email != "" {
				snap.Email = email
			}
			if note := strings.TrimSpace(auth.Attributes["note"]); note != "" {
				snap.Nickname = note
			} else {
				snap.Nickname = ""
			}
		}
		out = append(out, snap)
	}
	// Credentials that exist but have never been observed still show up.
	for id, auth := range live {
		if !Pollable(auth) && !auth.Disabled {
			continue
		}
		seen := false
		for _, snap := range out {
			if snap.AuthID == id {
				seen = true
				break
			}
		}
		if !seen && Pollable(auth) {
			out = append(out, s.baseSnapshot(auth))
		}
	}
	return out, nil
}

// Pool builds the pooled view for a provider.
func (s *Service) Pool(opts PoolOptions) (PoolResult, error) {
	snaps, errAccounts := s.Accounts()
	if errAccounts != nil {
		return PoolResult{}, errAccounts
	}
	if opts.PlanWeights == nil {
		opts.PlanWeights = s.planWeights
	}
	if opts.Now.IsZero() {
		opts.Now = s.now()
	}
	return BuildPool(snaps, s.store.Samples, opts)
}

func (s *Service) clientFor(auth *coreauth.Auth) *http.Client {
	candidates := []string{}
	if auth != nil && strings.TrimSpace(auth.ProxyURL) != "" {
		candidates = append(candidates, strings.TrimSpace(auth.ProxyURL))
	}
	if s.cfg != nil && strings.TrimSpace(s.cfg.ProxyURL) != "" {
		candidates = append(candidates, strings.TrimSpace(s.cfg.ProxyURL))
	}
	key := strings.Join(candidates, "|")
	s.clientsMu.Lock()
	defer s.clientsMu.Unlock()
	if client, ok := s.clients[key]; ok {
		return client
	}
	var transport http.RoundTripper
	for _, raw := range candidates {
		if t, _, errBuild := proxyutil.BuildHTTPTransport(raw); errBuild == nil && t != nil {
			transport = t
			break
		}
	}
	if transport == nil {
		transport = proxyutil.NewDirectTransport()
	}
	client := &http.Client{Transport: transport}
	s.clients[key] = client
	return client
}

func bearerToken(auth *coreauth.Auth) string {
	if auth == nil || auth.Metadata == nil {
		return ""
	}
	if token, ok := auth.Metadata["access_token"].(string); ok {
		return strings.TrimSpace(token)
	}
	return ""
}

func authEmail(auth *coreauth.Auth) string {
	if auth == nil {
		return ""
	}
	if auth.Metadata != nil {
		if v, ok := auth.Metadata["email"].(string); ok && strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	if auth.Attributes != nil {
		for _, key := range []string{"email", "account_email"} {
			if v := strings.TrimSpace(auth.Attributes[key]); v != "" {
				return v
			}
		}
	}
	return ""
}

func codexClaims(auth *coreauth.Auth) (accountID, plan string) {
	if auth == nil || auth.Metadata == nil {
		return "", ""
	}
	raw, ok := auth.Metadata["id_token"].(string)
	if !ok || strings.TrimSpace(raw) == "" {
		return "", ""
	}
	claims, errParse := codexauth.ParseJWTToken(strings.TrimSpace(raw))
	if errParse != nil || claims == nil {
		return "", ""
	}
	return claims.GetAccountID(), claims.GetPlanType()
}

func mergeWindows(existing, incoming []Window) []Window {
	out := make([]Window, 0, len(existing)+len(incoming))
	replaced := map[string]bool{}
	for _, w := range incoming {
		replaced[w.ID] = true
	}
	for _, w := range existing {
		if !replaced[w.ID] {
			out = append(out, w)
		}
	}
	out = append(out, incoming...)
	sortWindows(out)
	return out
}

// resultHook feeds response headers from every proxied request into the store.
type resultHook struct {
	coreauth.NoopHook
	svc *Service
}

func (h *resultHook) OnResult(ctx context.Context, result coreauth.Result) {
	if h == nil || h.svc == nil || result.AuthID == "" || result.SkipQuotaObservation {
		return
	}
	if !result.Success && result.Error != nil && result.Error.HTTPStatus == http.StatusTooManyRequests {
		h.svc.verifyCooldownLater(result.AuthID)
	}
	headers := internallogging.GetResponseHeaders(ctx)
	var signals map[string]string
	if len(headers) == 0 {
		if auth, ok := h.svc.managerRef().GetByID(result.AuthID); ok && auth != nil {
			signals = auth.Quota.Signals
		}
	}
	if len(headers) == 0 && len(signals) == 0 {
		return
	}
	// Never block the request path on disk writes.
	go h.svc.Observe(result.AuthID, headers, signals)
}

// verifyCooldownLater schedules one usage poll for a credential shortly after
// it was cooled down by a 429, debounced to once per minute per credential.
// The poll runs ReconcileCooldown, so a cooldown the upstream does not agree
// with is cleared within seconds instead of waiting for the periodic loop or
// a manual action.
func (s *Service) verifyCooldownLater(authID string) {
	if s == nil || s.pollDisabled {
		return
	}
	now := s.now()
	s.verifiedMu.Lock()
	if last, ok := s.verifiedAt[authID]; ok && now.Sub(last) < time.Minute {
		s.verifiedMu.Unlock()
		return
	}
	s.verifiedAt[authID] = now
	s.verifiedMu.Unlock()
	go func() {
		time.Sleep(s.verifyAfter)
		manager := s.managerRef()
		if manager == nil {
			return
		}
		auth, ok := manager.GetByID(authID)
		if !ok || auth == nil || !Pollable(auth) {
			return
		}
		if errPoll := s.PollAuth(context.Background(), auth); errPoll != nil {
			log.Debugf("quota: post-429 verification poll for %s failed: %v", authID, errPoll)
		}
	}()
}
