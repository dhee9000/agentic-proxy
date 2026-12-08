// Package pricing estimates the list-price cost of a request from its token
// counts. It is a static table keyed by model pattern, optionally extended
// from config, plus a billing classifier that tells the panel whether a
// credential's cost is real spend (metered key) or a list-price equivalent
// (quota-billed subscription).
package pricing

import (
	"net/http"
	"path"
	"sort"
	"strings"
	"sync/atomic"

	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
)

// Price is USD per million tokens for each billed bucket.
type Price struct {
	Input      float64 `json:"input"`
	Output     float64 `json:"output"`
	CacheRead  float64 `json:"cache_read"`
	CacheWrite float64 `json:"cache_write"`
}

// Entry is one row of the table: a model prefix or glob and its price.
type Entry struct {
	Pattern string `json:"model"`
	Price
	// Origin is "default" for the built-in table and "config" for overrides.
	Origin string `json:"origin,omitempty"`
}

// Table resolves models to prices. Zero value is empty; use New.
type Table struct {
	entries []Entry
}

// New builds a table from the built-in rows plus overrides. An override with
// the same pattern as a built-in row replaces it; new patterns are added.
func New(overrides []config.PricingConfig) *Table {
	byPattern := make(map[string]Entry, len(defaultTable)+len(overrides))
	for _, entry := range defaultTable {
		entry.Pattern = normalize(entry.Pattern)
		entry.Origin = "default"
		byPattern[entry.Pattern] = entry
	}
	for _, raw := range overrides {
		pattern := normalize(raw.Model)
		if pattern == "" {
			continue
		}
		byPattern[pattern] = Entry{
			Pattern: pattern,
			Price:   Price{Input: raw.Input, Output: raw.Output, CacheRead: raw.CacheRead, CacheWrite: raw.CacheWrite},
			Origin:  "config",
		}
	}
	entries := make([]Entry, 0, len(byPattern))
	for _, entry := range byPattern {
		entries = append(entries, entry)
	}
	// Longest pattern first so the first match is the most specific one.
	sort.Slice(entries, func(i, j int) bool {
		li, lj := specificity(entries[i].Pattern), specificity(entries[j].Pattern)
		if li != lj {
			return li > lj
		}
		return entries[i].Pattern < entries[j].Pattern
	})
	return &Table{entries: entries}
}

// Entries returns the effective rows, most specific first.
func (t *Table) Entries() []Entry {
	out := make([]Entry, len(t.entries))
	copy(out, t.entries)
	return out
}

// Lookup returns the price for a model, matching the longest pattern.
func (t *Table) Lookup(model string) (Price, bool) {
	name := normalize(model)
	if name == "" {
		return Price{}, false
	}
	for _, entry := range t.entries {
		if matches(entry.Pattern, name) {
			return entry.Price, true
		}
	}
	return Price{}, false
}

// Cost prices a request. priced is false when the model is unknown; usd is 0 then.
func (t *Table) Cost(model string, in, out, cacheRead, cacheWrite int64) (usd float64, priced bool) {
	price, ok := t.Lookup(model)
	if !ok {
		return 0, false
	}
	usd = (float64(in)*price.Input + float64(out)*price.Output +
		float64(cacheRead)*price.CacheRead + float64(cacheWrite)*price.CacheWrite) / 1e6
	return usd, true
}

// matches reports whether pattern covers name: a glob when it holds '*',
// otherwise a prefix.
func matches(pattern, name string) bool {
	if strings.Contains(pattern, "*") {
		if ok, errMatch := path.Match(pattern, name); errMatch == nil && ok {
			return true
		}
		// A glob without a trailing star still covers longer names ("gemini-*-pro" -> gemini-3-pro-preview).
		if !strings.HasSuffix(pattern, "*") {
			ok, errMatch := path.Match(pattern+"*", name)
			return errMatch == nil && ok
		}
		return false
	}
	return strings.HasPrefix(name, pattern)
}

// specificity ranks patterns: literal characters count, wildcards do not.
func specificity(pattern string) int {
	return len(strings.ReplaceAll(pattern, "*", ""))
}

// normalize lowercases, trims a "provider/" prefix, and turns dots into dashes
// so "claude-opus-5.5" and "claude-opus-5-5" are the same model.
func normalize(model string) string {
	model = strings.ToLower(strings.TrimSpace(model))
	if i := strings.LastIndex(model, "/"); i >= 0 {
		model = model[i+1:]
	}
	return strings.ReplaceAll(model, ".", "-")
}

var current atomic.Pointer[Table]

func init() {
	current.Store(New(nil))
}

// Configure replaces the process-wide table with the built-in rows plus the
// overrides from observability.pricing.
func Configure(cfg *config.Config) {
	if cfg == nil {
		current.Store(New(nil))
		return
	}
	current.Store(New(cfg.Pricing))
}

// Current returns the process-wide table.
func Current() *Table { return current.Load() }

// Lookup is Current().Lookup.
func Lookup(model string) (Price, bool) { return Current().Lookup(model) }

// Cost is Current().Cost.
func Cost(model string, in, out, cacheRead, cacheWrite int64) (float64, bool) {
	return Current().Cost(model, in, out, cacheRead, cacheWrite)
}

// Billing classifications.
const (
	BillingMetered      = "metered"
	BillingSubscription = "subscription"
)

// subscriptionProviders are OAuth-only channels whose usage draws down a plan
// quota rather than a balance. Used when the credential kind is unknown.
var subscriptionProviders = map[string]bool{
	"claude": true, "codex": true, "gemini-cli": true, "gemini": true, "antigravity": true,
	"kimi": true, "kimi-code": true, "iflow": true, "qwen": true, "devin": true, "copilot": true,
}

// Billing classifies a credential: "metered" for API keys (Anthropic/OpenAI
// keys, Vertex service accounts, xAI, Moonshot, DeepSeek, compatibility
// providers) whose cost is real spend, "subscription" for OAuth logins
// (Claude, Codex, Gemini CLI, Antigravity, Kimi Code) whose cost is a
// list-price equivalent. authKind is the sdk auth kind ("apikey"/"oauth");
// when empty the provider decides.
func Billing(provider, authKind string) string {
	switch strings.ToLower(strings.TrimSpace(authKind)) {
	case "apikey", "api-key", "api_key":
		return BillingMetered
	case "oauth":
		return BillingSubscription
	}
	if subscriptionProviders[strings.ToLower(strings.TrimSpace(provider))] {
		return BillingSubscription
	}
	return BillingMetered
}

// RegisterRoutes mounts GET /agentic/pricing: the effective table and its date.
func RegisterRoutes(group *gin.RouterGroup) {
	group.GET("/agentic/pricing", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"as_of": AsOf, "source": Source, "rows": Current().Entries()})
	})
}
