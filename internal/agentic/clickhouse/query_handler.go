package clickhouse

import (
	"context"
	"net/http"
	"net/url"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/agentic/pricing"
)

// queryNames is the allowlist served by GET /agentic/clickhouse/query/:name.
var queryNames = map[string]bool{
	"requests": true, "request": true, "insights_summary": true, "insights_series": true,
	"insights_breakdown": true, "insights_failures": true, "archive_stats": true,
	"costs_summary": true, "costs_series": true, "costs_breakdown": true,
}

// RegisterQueryRoutes mounts the named-query endpoint. A nil service answers
// {"enabled": false} so the panel can show its disabled state.
func (s *Service) RegisterQueryRoutes(group *gin.RouterGroup) {
	group.GET("/agentic/clickhouse/query/:name", func(c *gin.Context) {
		name := c.Param("name")
		if !queryNames[name] {
			c.JSON(http.StatusNotFound, gin.H{"error": "unknown query", "message": "unknown query: " + name})
			return
		}
		if s == nil {
			c.JSON(http.StatusOK, gin.H{"enabled": false})
			return
		}
		body, status := s.RunQuery(c.Request.Context(), name, c.Request.URL.Query(), time.Now())
		c.JSON(status, body)
	})
}

// RunQuery executes a named query and shapes the response for the panel.
func (s *Service) RunQuery(ctx context.Context, name string, values url.Values, now time.Time) (gin.H, int) {
	in, errParse := ParseQueryInput(name, values, now)
	if errParse != nil {
		return gin.H{"error": "bad_request", "message": errParse.Error()}, http.StatusBadRequest
	}
	in.Database = s.client.settings.Database
	q, errBuild := BuildQuery(in)
	if errBuild != nil {
		return gin.H{"error": "bad_request", "message": errBuild.Error()}, http.StatusBadRequest
	}
	rows, errRows := s.client.QueryRows(ctx, q)
	if errRows != nil {
		return gin.H{"error": "clickhouse_unavailable", "message": "ClickHouse query failed: " + errRows.Error()}, http.StatusServiceUnavailable
	}
	out := gin.H{"enabled": true, "from": in.From.UTC().Format(time.RFC3339Nano), "to": in.To.UTC().Format(time.RFC3339Nano)}
	switch name {
	case "requests":
		for _, row := range rows {
			annotateCost(row)
		}
		out["rows"] = rows
		if len(rows) >= in.Limit && len(rows) > 0 {
			last := rows[len(rows)-1]
			out["next_cursor"] = asString(last["ts"]) + "|" + asString(last["request_id"])
		}
	case "request":
		if len(rows) == 0 {
			return gin.H{"error": "not_found", "message": "request not found"}, http.StatusNotFound
		}
		row := rows[0]
		row["request_headers"] = redactHeadersColumn(row["request_headers"])
		row["response_headers"] = redactHeadersColumn(row["response_headers"])
		row["upstream"] = upstreamExchanges(row)
		delete(row, "upstream_request")
		delete(row, "upstream_response")
		annotateCost(row)
		out["row"] = row
	case "insights_summary":
		var current, previous map[string]any
		for _, row := range rows {
			if asFloat(row["current"]) > 0 {
				current = row
			} else {
				previous = row
			}
		}
		out["current"] = summaryOrZero(current)
		out["previous"] = summaryOrZero(previous)
		out["previous_from"] = in.From.Add(-in.To.Sub(in.From)).UTC().Format(time.RFC3339Nano)
	case "insights_series":
		out["bucket_seconds"] = bucketSeconds(in.To.Sub(in.From))
		out["rows"] = rows
	case "insights_breakdown":
		var total float64
		for _, row := range rows {
			total += asFloat(row["tokens"])
		}
		for _, row := range rows {
			share := 0.0
			if total > 0 {
				share = asFloat(row["tokens"]) / total
			}
			row["share"] = share
		}
		out["by"] = in.By
		out["total_tokens"] = total
		out["rows"] = rows
	case "costs_summary":
		for key, value := range reduceCostSummary(rows, in.To.Sub(in.From)) {
			out[key] = value
		}
		out["previous_from"] = in.From.Add(-in.To.Sub(in.From)).UTC().Format(time.RFC3339Nano)
		out["pricing_as_of"] = pricing.AsOf
	case "costs_series":
		out["bucket_seconds"] = bucketSeconds(in.To.Sub(in.From))
		out["group"] = in.By
		out["rows"] = reduceCostSeries(rows)
	case "costs_breakdown":
		reduced, total := reduceCostBreakdown(rows)
		out["by"] = in.By
		out["total_usd"] = total
		out["rows"] = reduced
	case "archive_stats":
		stats := map[string]any{"rows": 0.0, "bytes_on_disk": 0.0, "oldest": "", "newest": ""}
		if len(rows) > 0 {
			count := asFloat(rows[0]["rows"])
			stats["rows"] = count
			stats["bytes_on_disk"] = asFloat(rows[0]["bytes_on_disk"])
			// min/max of an empty table come back as the epoch; hide them.
			if count > 0 {
				stats["oldest"] = asString(rows[0]["oldest"])
				stats["newest"] = asString(rows[0]["newest"])
			}
		}
		out["stats"] = stats
	case "insights_failures":
		for _, row := range rows {
			total := asFloat(row["total"])
			rate := 0.0
			if total > 0 {
				rate = asFloat(row["count"]) / total
			}
			row["rate"] = rate
		}
		out["rows"] = rows
	}
	return out, http.StatusOK
}

// upstreamExchanges lists what went to the provider. One exchange today; the
// list shape leaves room for retries/fallbacks once the sink records them.
func upstreamExchanges(row map[string]any) []map[string]any {
	request := asString(row["upstream_request"])
	response := asString(row["upstream_response"])
	if request == "" && response == "" {
		return []map[string]any{}
	}
	return []map[string]any{{"request": request, "response": response, "status": row["upstream_status"]}}
}

func summaryOrZero(row map[string]any) map[string]any {
	if row != nil {
		delete(row, "current")
		return row
	}
	return map[string]any{
		"requests": 0, "succeeded": 0, "failed_requests": 0, "input_tokens": 0, "output_tokens": 0, "reasoning_tokens": 0,
		"cache_read_tokens": 0, "cache_write_tokens": 0, "total_tokens": 0, "latency_p50": 0, "latency_p95": 0, "ttft_p50": 0,
	}
}

func asString(value any) string {
	if s, ok := value.(string); ok {
		return s
	}
	return ""
}

func asFloat(value any) float64 {
	switch v := value.(type) {
	case float64:
		return v
	case float32:
		return float64(v)
	case int:
		return float64(v)
	case int64:
		return float64(v)
	case uint64:
		return float64(v)
	case bool:
		if v {
			return 1
		}
	}
	return 0
}
