package clickhouse

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/agentic/stats"
)

// rowQuerier is the slice of Client the summary adapter needs (faked in tests).
type rowQuerier interface {
	QueryRows(ctx context.Context, q Query) ([]map[string]any, error)
}

// SummaryProvider answers the dashboard usage summary from the ClickHouse
// archive. It groups archived requests by hour, model and client API key and
// hands the cells to stats.SummarizeCells, so periods, comparison windows,
// day boundaries and the client filter behave exactly like the in-memory
// tracker. Any transport or query error is returned to the caller, which
// falls back to memory.
type SummaryProvider struct {
	runner rowQuerier
	labels map[string]string
	now    func() time.Time
}

// SummaryProvider builds the adapter for the hub's client API keys. A nil
// service (sink disabled) returns a nil interface so the stats handler keeps
// using memory.
func (s *Service) SummaryProvider(apiKeys []string) stats.SummaryProvider {
	if s == nil || s.client == nil {
		return nil
	}
	return newSummaryProvider(s.client, apiKeys)
}

func newSummaryProvider(runner rowQuerier, apiKeys []string) *SummaryProvider {
	labels := make(map[string]string, len(apiKeys))
	for _, key := range apiKeys {
		if hash := hashAPIKey(key); hash != "" {
			labels[hash] = stats.ClientLabel(key)
		}
	}
	return &SummaryProvider{runner: runner, labels: labels, now: func() time.Time { return time.Now().UTC() }}
}

// clientLabel maps an archived api_key_hash back to the masked label the
// tracker uses. Keys no longer in the config keep a short hash-derived label
// so their traffic still shows up instead of merging into "unattributed".
func (p *SummaryProvider) clientLabel(hash string) string {
	hash = strings.TrimSpace(hash)
	if hash == "" {
		return stats.UnattributedClient
	}
	if label, ok := p.labels[hash]; ok {
		return label
	}
	if len(hash) > 6 {
		hash = hash[:6]
	}
	return "key…" + hash
}

// buildUsageSummaryQuery selects hourly cells over [from, to). It lives next
// to BuildQuery rather than inside it because the dashboard calls it directly,
// not through the allowlisted /query/:name endpoint.
func buildUsageSummaryQuery(from, to time.Time) Query {
	params := map[string]string{"from": formatTS(from), "to": formatTS(to)}
	window := "ts >= {from:DateTime64(3)} AND ts < {to:DateTime64(3)}"
	return Query{SQL: "SELECT toUnixTimestamp(toStartOfHour(ts)) AS hour, provider, model, api_key_hash," +
		" count() AS requests, countIf(failed = 0) AS success, countIf(failed = 1) AS failed_requests," +
		" sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens," +
		" sum(cache_read_tokens) AS cache_read_tokens, sum(cache_write_tokens) AS cache_write_tokens," +
		" sum(reasoning_tokens) AS reasoning_tokens, sum(total_tokens) AS total_tokens" +
		" FROM requests WHERE " + window +
		" GROUP BY hour, provider, model, api_key_hash ORDER BY hour", Params: params}
}

// Summarize implements stats.SummaryProvider.
func (p *SummaryProvider) Summarize(ctx context.Context, q stats.Query) (stats.Summary, error) {
	if p == nil || p.runner == nil {
		return stats.Summary{}, fmt.Errorf("clickhouse summary: not configured")
	}
	now := p.now()
	_, to, prevFrom, _, _ := stats.Range(q.Period, now, q.OffsetMinutes)
	rows, errRows := p.runner.QueryRows(ctx, buildUsageSummaryQuery(prevFrom.Truncate(time.Hour), to))
	if errRows != nil {
		return stats.Summary{}, fmt.Errorf("clickhouse summary: %w", errRows)
	}
	cells := make([]stats.Cell, 0, len(rows))
	for _, row := range rows {
		model := strings.TrimSpace(asString(row["model"]))
		if model == "" {
			model = "unknown"
		}
		cells = append(cells, stats.Cell{
			Hour:     int64(asFloat(row["hour"])),
			Provider: strings.ToLower(strings.TrimSpace(asString(row["provider"]))),
			Model:    model,
			Client:   p.clientLabel(asString(row["api_key_hash"])),
			Counters: stats.Counters{
				Requests:         int64(asFloat(row["requests"])),
				Success:          int64(asFloat(row["success"])),
				Failed:           int64(asFloat(row["failed_requests"])),
				InputTokens:      int64(asFloat(row["input_tokens"])),
				OutputTokens:     int64(asFloat(row["output_tokens"])),
				CacheReadTokens:  int64(asFloat(row["cache_read_tokens"])),
				CacheWriteTokens: int64(asFloat(row["cache_write_tokens"])),
				ReasoningTokens:  int64(asFloat(row["reasoning_tokens"])),
				TotalTokens:      int64(asFloat(row["total_tokens"])),
			},
		})
	}
	out := stats.SummarizeCells(cells, q, now)
	out.Source = stats.SourceClickHouse
	return out, nil
}
