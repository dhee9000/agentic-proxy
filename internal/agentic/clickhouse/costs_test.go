package clickhouse

import (
	"math"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestBuildQueryCosts(t *testing.T) {
	t.Parallel()
	base := QueryInput{From: queryNow.Add(-time.Hour), To: queryNow, Limit: 50}

	in := base
	in.Name = "costs_summary"
	in.Client = "claude-code"
	q, err := BuildQuery(in)
	if err != nil {
		t.Fatalf("summary: %v", err)
	}
	for _, want := range []string{"multiIf(ts < {from:DateTime64(3)}, 0, ts < {burn_60:DateTime64(3)}, 1, ts < {burn_15:DateTime64(3)}, 2, ts < {burn_5:DateTime64(3)}, 3, 4) AS slice",
		"sum(cache_write_tokens) AS cache_write_tokens", "ts >= {prev_from:DateTime64(3)}", "client = {client:String}", "GROUP BY slice, model"} {
		if !strings.Contains(q.SQL, want) {
			t.Errorf("summary SQL missing %q:\n%s", want, q.SQL)
		}
	}
	wantParams := map[string]string{"prev_from": "2026-12-07 10:00:00.000", "burn_60": "2026-12-07 11:00:00.000",
		"burn_15": "2026-12-07 11:45:00.000", "burn_5": "2026-12-07 11:55:00.000", "client": "claude-code"}
	for key, want := range wantParams {
		if q.Params[key] != want {
			t.Errorf("summary param %s = %q want %q", key, q.Params[key], want)
		}
	}

	in = base
	in.Name = "costs_series"
	in.By = "auth"
	q, err = BuildQuery(in)
	if err != nil {
		t.Fatalf("series: %v", err)
	}
	for _, want := range []string{"INTERVAL 300 SECOND", "if(auth_email != '', auth_email, auth_id) AS key, model", "GROUP BY bucket, key, model"} {
		if !strings.Contains(q.SQL, want) {
			t.Errorf("series SQL missing %q:\n%s", want, q.SQL)
		}
	}
	in.By = "provider"
	if _, err = BuildQuery(in); err == nil {
		t.Error("series must reject the provider group")
	}
	in.By = "status"
	if _, err = BuildQuery(in); err == nil {
		t.Error("series must reject unknown groups")
	}

	in = base
	in.Name = "costs_breakdown"
	in.By = "provider"
	q, err = BuildQuery(in)
	if err != nil {
		t.Fatalf("breakdown: %v", err)
	}
	if !strings.Contains(q.SQL, "SELECT provider AS key, model, count() AS requests") || !strings.Contains(q.SQL, "GROUP BY key, model") {
		t.Errorf("breakdown SQL:\n%s", q.SQL)
	}
	in.By = "status"
	if _, err = BuildQuery(in); err == nil {
		t.Error("breakdown must reject unknown dimensions")
	}
}

func TestParseQueryInputGroupAlias(t *testing.T) {
	t.Parallel()
	values, _ := url.ParseQuery("group=Key")
	in, err := ParseQueryInput("costs_series", values, queryNow)
	if err != nil || in.By != "key" {
		t.Fatalf("by=%q err=%v", in.By, err)
	}
}

// Opus 5.5: 4/20/0.20/5 per million. 1M in + 1M out = 24 USD.
func opusRow(extra map[string]any) map[string]any {
	row := map[string]any{"model": "claude-opus-5-5", "requests": 2.0, "input_tokens": 1_000_000.0, "output_tokens": 1_000_000.0,
		"cache_read_tokens": 0.0, "cache_write_tokens": 0.0}
	for k, v := range extra {
		row[k] = v
	}
	return row
}

func TestAnnotateCost(t *testing.T) {
	t.Parallel()
	row := opusRow(nil)
	annotateCost(row)
	if math.Abs(row["cost_usd"].(float64)-24) > 1e-9 || row["priced"] != 1 {
		t.Fatalf("row = %v", row)
	}
	unknown := map[string]any{"model": "grok-imagine-video", "input_tokens": 5.0, "output_tokens": 5.0}
	annotateCost(unknown)
	if unknown["cost_usd"].(float64) != 0 || unknown["priced"] != 0 {
		t.Fatalf("unknown = %v", unknown)
	}
}

func TestReduceCostSummary(t *testing.T) {
	t.Parallel()
	rows := []map[string]any{
		opusRow(map[string]any{"slice": 0.0}),                                    // previous window
		opusRow(map[string]any{"slice": 1.0}),                                    // current, older than 60m
		opusRow(map[string]any{"slice": 2.0}),                                    // within 60m
		opusRow(map[string]any{"slice": 3.0}),                                    // within 15m
		opusRow(map[string]any{"slice": 4.0}),                                    // within 5m
		{"slice": 4.0, "model": "mystery", "requests": 3.0, "input_tokens": 9.0}, // unpriced
	}
	out := reduceCostSummary(rows, 2*time.Hour)
	current := out["current"].(*costTotals)
	previous := out["previous"].(*costTotals)
	if math.Abs(current.USD-96) > 1e-9 || current.PricedRequests != 8 || current.UnpricedRequests != 3 || current.Requests != 11 {
		t.Fatalf("current = %+v", current)
	}
	if math.Abs(previous.USD-24) > 1e-9 || previous.Requests != 2 {
		t.Fatalf("previous = %+v", previous)
	}
	unpriced := out["unpriced_models"].([]map[string]any)
	if len(unpriced) != 1 || unpriced[0]["model"] != "mystery" || unpriced[0]["requests"] != 3 {
		t.Fatalf("unpriced = %v", unpriced)
	}
	burn := out["burn"].(map[string]any)
	check := func(key string, usd, perHour float64) {
		rate := burn[key].(map[string]any)
		if math.Abs(rate["usd"].(float64)-usd) > 1e-9 || math.Abs(rate["usd_per_hour"].(float64)-perHour) > 1e-6 {
			t.Errorf("burn %s = %v want usd=%v per_hour=%v", key, rate, usd, perHour)
		}
	}
	check("5m0s", 24, 24*12)
	check("15m0s", 48, 48*4)
	check("1h0m0s", 72, 72)

	// A window shorter than a slice clips the rate to the window.
	short := reduceCostSummary(rows[:5], 30*time.Minute)
	rate := short["burn"].(map[string]any)["1h0m0s"].(map[string]any)
	if rate["seconds"] != 1800 || math.Abs(rate["usd_per_hour"].(float64)-144) > 1e-6 {
		t.Fatalf("clipped burn = %v", rate)
	}
}

func TestReduceCostSeries(t *testing.T) {
	t.Parallel()
	rows := []map[string]any{
		opusRow(map[string]any{"bucket": "2026-12-07 11:00:00.000", "key": "claude-code"}),
		{"bucket": "2026-12-07 11:00:00.000", "key": "claude-code", "model": "claude-haiku-5-5", "requests": 1.0, "input_tokens": 1_000_000.0, "output_tokens": 0.0},
		{"bucket": "2026-12-07 11:00:00.000", "key": "cursor", "model": "mystery", "requests": 4.0, "input_tokens": 10.0},
		opusRow(map[string]any{"bucket": "2026-12-07 11:05:00.000", "key": "claude-code"}),
	}
	out := reduceCostSeries(rows)
	if len(out) != 3 {
		t.Fatalf("rows = %v", out)
	}
	first := out[0]
	if first["key"] != "claude-code" || math.Abs(first["usd"].(float64)-24.1) > 1e-9 || first["requests"] != 3.0 || first["tokens"] != 3_000_000.0 {
		t.Fatalf("first = %v", first)
	}
	if out[1]["key"] != "cursor" || out[1]["usd"] != 0.0 || out[1]["unpriced_requests"] != 4.0 {
		t.Fatalf("second = %v", out[1])
	}
	if out[2]["bucket"] != "2026-12-07 11:05:00.000" {
		t.Fatalf("third = %v", out[2])
	}
}

func TestReduceCostBreakdown(t *testing.T) {
	t.Parallel()
	rows := []map[string]any{
		opusRow(map[string]any{"key": "a"}),
		{"key": "a", "model": "claude-haiku-5-5", "requests": 1.0, "input_tokens": 1_000_000.0, "output_tokens": 0.0},
		opusRow(map[string]any{"key": "b", "input_tokens": 0.0, "output_tokens": 0.0, "cache_read_tokens": 5_000_000.0}),
		{"key": "c", "model": "mystery", "requests": 7.0, "input_tokens": 10.0},
	}
	out, total := reduceCostBreakdown(rows)
	if math.Abs(total-25.1) > 1e-9 || len(out) != 3 {
		t.Fatalf("total=%v rows=%v", total, out)
	}
	if out[0]["key"] != "a" || out[0]["models"] != 2 || math.Abs(out[0]["share"].(float64)-24.1/25.1) > 1e-9 {
		t.Fatalf("first = %v", out[0])
	}
	if out[1]["key"] != "b" || math.Abs(out[1]["usd"].(float64)-1) > 1e-9 {
		t.Fatalf("second = %v", out[1])
	}
	if out[2]["key"] != "c" || out[2]["usd"] != 0.0 || out[2]["unpriced_requests"] != 7.0 || out[2]["share"] != 0.0 {
		t.Fatalf("third = %v", out[2])
	}
}
