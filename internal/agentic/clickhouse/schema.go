package clickhouse

import (
	"context"
	"fmt"
	"strings"
)

// requestsDDL is the archive table. Bodies use ZSTD so months of traffic fit in
// a few GB; ORDER BY makes per-provider time-range scans cheap.
const requestsDDL = `CREATE TABLE IF NOT EXISTS %s.requests (
  ts DateTime64(3, 'UTC'),
  request_id String,
  method LowCardinality(String),
  path String,
  client LowCardinality(String),
  client_ip String,
  user_agent String,
  api_key_hash String,
  session_id String,
  parent_session_id String,
  provider LowCardinality(String),
  model LowCardinality(String),
  alias String,
  response_model String,
  auth_id String,
  auth_index String,
  auth_email String,
  transport LowCardinality(String),
  status UInt16,
  upstream_status UInt16,
  failed UInt8,
  failure_code LowCardinality(String),
  error String,
  latency_ms UInt32,
  ttft_ms UInt32,
  input_tokens UInt64,
  output_tokens UInt64,
  reasoning_tokens UInt64,
  cache_read_tokens UInt64,
  cache_write_tokens UInt64,
  total_tokens UInt64,
  request_headers String CODEC(ZSTD(3)),
  request_body String CODEC(ZSTD(3)),
  response_headers String CODEC(ZSTD(3)),
  response_body String CODEC(ZSTD(3)),
  upstream_request String CODEC(ZSTD(3)),
  upstream_response String CODEC(ZSTD(3)),
  quota_signals String CODEC(ZSTD(3)),
  usage_joined UInt8
) ENGINE = MergeTree
PARTITION BY toYYYYMM(ts)
ORDER BY (provider, ts, request_id)%s`

// EnsureSchema creates the database and table if needed.
func EnsureSchema(ctx context.Context, client *Client, settings Settings) error {
	db := settings.Database
	if strings.ContainsAny(db, "`\"'; ") {
		return fmt.Errorf("invalid database name %q", db)
	}
	if errDB := client.Exec(ctx, "CREATE DATABASE IF NOT EXISTS "+db); errDB != nil {
		return fmt.Errorf("create database: %w", errDB)
	}
	ttl := ""
	if settings.RetentionDays > 0 {
		ttl = fmt.Sprintf("\nTTL toDateTime(ts) + INTERVAL %d DAY", settings.RetentionDays)
	}
	if errTable := client.Exec(ctx, fmt.Sprintf(requestsDDL, db, ttl)); errTable != nil {
		return fmt.Errorf("create requests table: %w", errTable)
	}
	return nil
}
