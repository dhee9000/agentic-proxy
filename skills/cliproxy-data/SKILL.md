---
name: cliproxy-data
description: Query the agentic-proxy ClickHouse archive of every proxied Claude/Codex request (tokens by category, cache hit ratio, failures by tool/model, per-session audits, cost-equivalent estimates). Use when asked about proxy usage history, what the agents have been doing, token spend, cache efficiency, or failure patterns.
---

# cliproxy-data

All traffic through agentic-proxy is archived in ClickHouse, table
`agentic_proxy.requests` (one row per inbound request, joined with the usage
record). Query it over HTTP:

```bash
CH=${CLICKHOUSE_URL:-http://clickhouse.lan:8123}
curl -s "$CH/?user=${CLICKHOUSE_USER:-agentic}&password=${CLICKHOUSE_PASSWORD:-change-me}" \
  --data-binary "SELECT count() FROM agentic_proxy.requests FORMAT PrettyCompact"
```

Always add `FORMAT PrettyCompact` (tables) or `FORMAT JSONEachRow` (to parse).
Bodies are large: never `SELECT *`; select the columns you need and `LIMIT`.

## Columns

| column | meaning |
| --- | --- |
| `ts` | request received (DateTime64) |
| `request_id` | UUID v7, same id as the proxy request log files |
| `method`, `path` | inbound route (`/v1/messages`, `/v1/responses`, ...) |
| `client` | `claude-code`, `codex`, `t3code`, or `other` (from User-Agent) |
| `client_ip`, `user_agent` | caller |
| `session_id`, `parent_session_id` | thread identity used for affinity |
| `provider`, `model`, `alias`, `response_model` | routing |
| `auth_id`, `auth_index`, `auth_email` | credential that served it |
| `transport` | `http`, `stream`, or `ws` |
| `status`, `upstream_status`, `failed`, `failure_code`, `error` | outcome |
| `latency_ms`, `ttft_ms` | timings |
| `input_tokens`, `output_tokens`, `reasoning_tokens`, `cache_read_tokens`, `cache_write_tokens`, `total_tokens` | usage |
| `request_headers`, `response_headers` | JSON (secrets redacted) |
| `request_body`, `response_body` | full payloads (client side) |
| `upstream_request`, `upstream_response` | what was sent to / received from the provider |
| `quota_signals` | JSON of rate-limit headers observed on this response |
| `usage_joined` | 1 when token accounting was attached |

## Canned queries over the management API

The hub serves the same canned queries without direct ClickHouse access, as
allowlisted, parameterised SQL (no raw SQL from the caller):
`GET /v8/management/agentic/clickhouse/query/<name>` with the management key.
Names: `requests` (filters `period`/`from`/`to`, `model`, `provider`, `auth`,
`key`, `client`, `status` = `2xx|4xx|5xx|failed|ok`, `session`, `limit` <= 200,
`cursor` from `next_cursor`), `request?id=<request_id>` (one row with bodies),
`insights_summary`, `insights_series`, `insights_breakdown?by=model|provider|client|key|status`,
`insights_failures`. `{"enabled":false}` means the sink is off; 503 means
ClickHouse is unreachable. These back the panel's Requests and Insights pages.

```bash
curl -s -H "Authorization: Bearer $MANAGEMENT_KEY" \
  "http://127.0.0.1:8317/v8/management/agentic/clickhouse/query/insights_breakdown?period=7d&by=model"
```

## Canned queries

Tokens by category (the stacked bar Theo shows):

```sql
SELECT
  sum(cache_read_tokens)  AS cache_reads,
  sum(cache_write_tokens) AS cache_writes,
  sum(input_tokens)       AS uncached_input,
  sum(output_tokens)      AS output,
  count()                 AS requests
FROM agentic_proxy.requests
WHERE ts > now() - INTERVAL 30 DAY FORMAT PrettyCompact
```

Cache hit ratio per session (affinity audit; low ratios mean account hops):

```sql
SELECT session_id, provider, uniqExact(auth_id) AS accounts, count() AS turns,
  round(sum(cache_read_tokens) / greatest(sum(cache_read_tokens)+sum(cache_write_tokens)+sum(input_tokens),1), 3) AS hit_ratio
FROM agentic_proxy.requests
WHERE ts > now() - INTERVAL 7 DAY AND session_id != ''
GROUP BY session_id, provider ORDER BY turns DESC LIMIT 20 FORMAT PrettyCompact
```

Failures by model and code:

```sql
SELECT provider, model, failure_code, upstream_status, count() AS n, any(error) AS sample
FROM agentic_proxy.requests WHERE failed = 1 AND ts > now() - INTERVAL 7 DAY
GROUP BY provider, model, failure_code, upstream_status ORDER BY n DESC LIMIT 30 FORMAT PrettyCompact
```

Tool calls that errored most often (Claude Messages format):

```sql
SELECT JSONExtractString(tool, 'name') AS tool_name, count() AS n
FROM agentic_proxy.requests
ARRAY JOIN JSONExtractArrayRaw(request_body, 'messages') AS msg
ARRAY JOIN JSONExtractArrayRaw(msg, 'content') AS tool
WHERE provider = 'claude' AND JSONExtractString(tool, 'type') = 'tool_result'
  AND JSONExtractBool(tool, 'is_error') AND ts > now() - INTERVAL 7 DAY
GROUP BY tool_name ORDER BY n DESC LIMIT 20 FORMAT PrettyCompact
```

Per-account load and API-equivalent spend (edit prices to taste, USD per MTok):

```sql
SELECT auth_email, provider, count() AS requests,
  round((sum(input_tokens)*3 + sum(cache_write_tokens)*3.75 + sum(cache_read_tokens)*0.3 + sum(output_tokens)*15)/1e6, 2) AS usd_equiv
FROM agentic_proxy.requests WHERE ts > now() - INTERVAL 30 DAY
GROUP BY auth_email, provider ORDER BY usd_equiv DESC FORMAT PrettyCompact
```

Disk footprint:

```sql
SELECT formatReadableSize(sum(bytes_on_disk)) AS on_disk, sum(rows) AS rows
FROM system.parts WHERE database='agentic_proxy' AND table='requests' AND active FORMAT PrettyCompact
```

## Extracting a dataset

```sql
SELECT request_body, response_body FROM agentic_proxy.requests
WHERE provider='claude' AND failed=0 AND output_tokens > 200 AND ts > now() - INTERVAL 90 DAY
FORMAT JSONEachRow
```

Pipe to a file; one JSON object per line.
