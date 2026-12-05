# ClickHouse for agentic-proxy

```bash
cd ops/clickhouse && docker compose up -d
curl -s 'http://localhost:8123/ping'            # Ok.
```

Proxy config (`observability.clickhouse` in config.yaml):

```yaml
observability:
  clickhouse:
    enabled: true
    url: "http://clickhouse.lan:8123"
    database: "agentic_proxy"
    username: "agentic"
    password: "change-me"
    bodies: true
    batch-size: 500
    flush-interval: "5s"
    spool-dir: "~/.cli-proxy-api/clickhouse-spool"
    spool-max-mb: 512
    retention-days: 0
```

The proxy creates the database and the `requests` table on start (see
`internal/agentic/clickhouse/schema.go`). While ClickHouse is down, batches
are spooled to `spool-dir` and replayed when it returns. Query it from chat
with the `cliproxy-data` skill in `skills/cliproxy-data/`.
