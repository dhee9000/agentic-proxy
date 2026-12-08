package clickhouse

import (
	"sort"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/agentic/pricing"
)

// Cost estimation happens in Go after the rows come back: ClickHouse sums
// tokens per model (and per bucket / dimension) and the pricing table turns
// the sums into USD. The table lives in the proxy, so prices can change
// without touching stored rows.

// costGroupColumns maps the costs_series / costs_breakdown dimension to a
// column expression. Accounts show their email when the sink resolved one.
var costGroupColumns = map[string]string{
	"model":    "model",
	"client":   "client",
	"key":      "api_key_hash",
	"auth":     "if(auth_email != '', auth_email, auth_id)",
	"provider": "provider",
}

const costBreakdownLimit = 50

// burnSlices are the trailing windows the summary reports a burn rate for.
var burnSlices = []time.Duration{5 * time.Minute, 15 * time.Minute, 60 * time.Minute}

// priceRow prices one aggregate row that carries a model and token sums.
func priceRow(row map[string]any) (usd float64, priced bool) {
	return pricing.Cost(asString(row["model"]), int64(asFloat(row["input_tokens"])), int64(asFloat(row["output_tokens"])),
		int64(asFloat(row["cache_read_tokens"])), int64(asFloat(row["cache_write_tokens"])))
}

// annotateCost adds cost_usd and priced to a request row in place.
func annotateCost(row map[string]any) {
	usd, priced := priceRow(row)
	row["cost_usd"] = usd
	row["priced"] = boolToInt(priced)
}

func boolToInt(v bool) int {
	if v {
		return 1
	}
	return 0
}

// costTotals accumulates one side of the summary.
type costTotals struct {
	USD              float64        `json:"total_usd"`
	Requests         float64        `json:"requests"`
	PricedRequests   float64        `json:"priced_requests"`
	UnpricedRequests float64        `json:"unpriced_requests"`
	Tokens           float64        `json:"tokens"`
	unpriced         map[string]int // model -> requests
}

func newCostTotals() *costTotals { return &costTotals{unpriced: map[string]int{}} }

func (c *costTotals) add(row map[string]any) {
	usd, priced := priceRow(row)
	requests := asFloat(row["requests"])
	c.Requests += requests
	c.Tokens += asFloat(row["input_tokens"]) + asFloat(row["output_tokens"]) + asFloat(row["cache_read_tokens"]) + asFloat(row["cache_write_tokens"])
	if priced {
		c.USD += usd
		c.PricedRequests += requests
		return
	}
	c.UnpricedRequests += requests
	c.unpriced[asString(row["model"])] += int(requests)
}

// unpricedModels lists unpriced models by request count, descending.
func (c *costTotals) unpricedModels() []map[string]any {
	out := make([]map[string]any, 0, len(c.unpriced))
	for model, requests := range c.unpriced {
		out = append(out, map[string]any{"model": model, "requests": requests})
	}
	sort.Slice(out, func(i, j int) bool {
		ri, rj := out[i]["requests"].(int), out[j]["requests"].(int)
		if ri != rj {
			return ri > rj
		}
		return out[i]["model"].(string) < out[j]["model"].(string)
	})
	return out
}

// reduceCostSummary folds costs_summary rows (model x slice) into the current
// and previous totals plus burn rates for the trailing slices. BuildQuery
// numbers the slices: 0 = previous window, 1 = current but older than every
// burn slice, 2 = within the last 60m, 3 = within 15m, 4 = within 5m.
func reduceCostSummary(rows []map[string]any, window time.Duration) map[string]any {
	current, previous := newCostTotals(), newCostTotals()
	burn := make([]*costTotals, len(burnSlices))
	for i := range burn {
		burn[i] = newCostTotals()
	}
	for _, row := range rows {
		slice := int(asFloat(row["slice"]))
		if slice <= 0 {
			previous.add(row)
			continue
		}
		current.add(row)
		// slice 2 falls inside 60m, 3 inside 15m and 60m, 4 inside all three.
		for i := range burnSlices {
			if slice >= len(burnSlices)+1-i {
				burn[i].add(row)
			}
		}
	}
	rates := make(map[string]any, len(burnSlices))
	for i, d := range burnSlices {
		effective := d
		if window < effective {
			effective = window
		}
		hours := effective.Hours()
		perHour := 0.0
		if hours > 0 {
			perHour = burn[i].USD / hours
		}
		key := d.String()
		rates[key] = map[string]any{"usd": burn[i].USD, "usd_per_hour": perHour, "requests": burn[i].Requests, "seconds": int(effective.Seconds())}
	}
	return map[string]any{
		"current":         current,
		"previous":        previous,
		"unpriced_models": current.unpricedModels(),
		"burn":            rates,
	}
}

// reduceCostSeries prices costs_series rows (bucket x key x model) and folds
// them to one row per bucket and key.
func reduceCostSeries(rows []map[string]any) []map[string]any {
	type acc struct {
		bucket, key           string
		usd, requests, tokens float64
		unpriced              float64
	}
	order := make([]string, 0, len(rows))
	byKey := make(map[string]*acc, len(rows))
	for _, row := range rows {
		bucket, key := asString(row["bucket"]), asString(row["key"])
		id := bucket + "\x00" + key
		entry, ok := byKey[id]
		if !ok {
			entry = &acc{bucket: bucket, key: key}
			byKey[id] = entry
			order = append(order, id)
		}
		usd, priced := priceRow(row)
		requests := asFloat(row["requests"])
		entry.requests += requests
		entry.tokens += asFloat(row["input_tokens"]) + asFloat(row["output_tokens"]) + asFloat(row["cache_read_tokens"]) + asFloat(row["cache_write_tokens"])
		if priced {
			entry.usd += usd
		} else {
			entry.unpriced += requests
		}
	}
	out := make([]map[string]any, 0, len(order))
	for _, id := range order {
		entry := byKey[id]
		out = append(out, map[string]any{"bucket": entry.bucket, "key": entry.key, "usd": entry.usd, "requests": entry.requests,
			"tokens": entry.tokens, "unpriced_requests": entry.unpriced})
	}
	return out
}

// reduceCostBreakdown prices costs_breakdown rows (key x model), folds them per
// key, sorts by USD and adds each key's share of the total.
func reduceCostBreakdown(rows []map[string]any) ([]map[string]any, float64) {
	type acc struct {
		usd, requests, tokens, unpriced float64
		models                          map[string]bool
	}
	byKey := make(map[string]*acc)
	for _, row := range rows {
		key := asString(row["key"])
		entry, ok := byKey[key]
		if !ok {
			entry = &acc{models: map[string]bool{}}
			byKey[key] = entry
		}
		usd, priced := priceRow(row)
		requests := asFloat(row["requests"])
		entry.requests += requests
		entry.tokens += asFloat(row["input_tokens"]) + asFloat(row["output_tokens"]) + asFloat(row["cache_read_tokens"]) + asFloat(row["cache_write_tokens"])
		if model := asString(row["model"]); model != "" {
			entry.models[model] = true
		}
		if priced {
			entry.usd += usd
		} else {
			entry.unpriced += requests
		}
	}
	total := 0.0
	out := make([]map[string]any, 0, len(byKey))
	for key, entry := range byKey {
		total += entry.usd
		out = append(out, map[string]any{"key": key, "usd": entry.usd, "requests": entry.requests, "tokens": entry.tokens,
			"unpriced_requests": entry.unpriced, "models": len(entry.models)})
	}
	sort.Slice(out, func(i, j int) bool {
		ui, uj := out[i]["usd"].(float64), out[j]["usd"].(float64)
		if ui != uj {
			return ui > uj
		}
		ri, rj := out[i]["requests"].(float64), out[j]["requests"].(float64)
		if ri != rj {
			return ri > rj
		}
		return out[i]["key"].(string) < out[j]["key"].(string)
	})
	if len(out) > costBreakdownLimit {
		out = out[:costBreakdownLimit]
	}
	for _, row := range out {
		share := 0.0
		if total > 0 {
			share = row["usd"].(float64) / total
		}
		row["share"] = share
	}
	return out, total
}
