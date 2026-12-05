// Package clickhouse streams every proxied request and response, joined with
// its usage record, into a ClickHouse table over the HTTP interface. Rows are
// batched, compressed, and spooled to disk while ClickHouse is unreachable so
// the proxy never blocks or loses the archive during an outage.
package clickhouse

import (
	"path/filepath"
	"strings"
	"time"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
)

// Settings is the resolved sink configuration.
type Settings struct {
	Enabled       bool
	URL           string
	Database      string
	Username      string
	Password      string
	Bodies        bool
	BatchSize     int
	FlushInterval time.Duration
	SpoolDir      string
	SpoolMaxBytes int64
	RetentionDays int
	MaxBodyBytes  int
}

const (
	defaultDatabase      = "agentic_proxy"
	defaultBatchSize     = 500
	defaultFlushInterval = 5 * time.Second
	defaultSpoolMaxMB    = 512
	defaultMaxBodyBytes  = 4 << 20
	tableRequests        = "requests"
)

// Resolve applies defaults to the raw config.
func Resolve(cfg *config.Config) Settings {
	s := Settings{Database: defaultDatabase, Bodies: true, BatchSize: defaultBatchSize, FlushInterval: defaultFlushInterval,
		SpoolMaxBytes: int64(defaultSpoolMaxMB) << 20, MaxBodyBytes: defaultMaxBodyBytes}
	if cfg == nil || cfg.ClickHouse == nil {
		return s
	}
	raw := cfg.ClickHouse
	s.Enabled = raw.Enabled && strings.TrimSpace(raw.URL) != ""
	s.URL = strings.TrimRight(strings.TrimSpace(raw.URL), "/")
	if db := strings.TrimSpace(raw.Database); db != "" {
		s.Database = db
	}
	s.Username = strings.TrimSpace(raw.Username)
	s.Password = raw.Password
	if raw.Bodies != nil {
		s.Bodies = *raw.Bodies
	}
	if raw.BatchSize > 0 {
		s.BatchSize = raw.BatchSize
	}
	if d, errParse := time.ParseDuration(strings.TrimSpace(raw.FlushInterval)); errParse == nil && d >= 500*time.Millisecond {
		s.FlushInterval = d
	}
	if raw.SpoolMaxMB > 0 {
		s.SpoolMaxBytes = int64(raw.SpoolMaxMB) << 20
	}
	s.RetentionDays = raw.RetentionDays
	if raw.MaxBodyBytes > 0 {
		s.MaxBodyBytes = raw.MaxBodyBytes
	}
	spool := strings.TrimSpace(raw.SpoolDir)
	if spool == "" {
		dir := "auths"
		if strings.TrimSpace(cfg.AuthDir) != "" {
			dir = cfg.AuthDir
		}
		spool = filepath.Join(dir, "clickhouse-spool")
	}
	s.SpoolDir = expandHome(spool)
	return s
}

func expandHome(path string) string {
	if strings.HasPrefix(path, "~/") {
		if home, errHome := homeDir(); errHome == nil {
			return filepath.Join(home, path[2:])
		}
	}
	return path
}
