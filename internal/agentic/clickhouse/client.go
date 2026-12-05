package clickhouse

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

func homeDir() (string, error) { return os.UserHomeDir() }

// Client talks to the ClickHouse HTTP interface.
type Client struct {
	settings Settings
	http     *http.Client
}

// NewClient builds a client for the settings. The HTTP client has a timeout
// because these are the sink's own background calls, not proxied traffic.
func NewClient(settings Settings) *Client {
	return &Client{settings: settings, http: &http.Client{Timeout: 60 * time.Second}}
}

func (c *Client) endpoint(query string, withDatabase bool) string {
	values := url.Values{}
	if query != "" {
		values.Set("query", query)
	}
	if withDatabase && c.settings.Database != "" {
		values.Set("database", c.settings.Database)
	}
	if len(values) == 0 {
		return c.settings.URL + "/"
	}
	return c.settings.URL + "/?" + values.Encode()
}

func (c *Client) do(ctx context.Context, target string, body io.Reader, gzipBody bool) error {
	req, errNew := http.NewRequestWithContext(ctx, http.MethodPost, target, body)
	if errNew != nil {
		return errNew
	}
	if c.settings.Username != "" {
		req.Header.Set("X-ClickHouse-User", c.settings.Username)
		req.Header.Set("X-ClickHouse-Key", c.settings.Password)
	}
	if gzipBody {
		req.Header.Set("Content-Encoding", "gzip")
	}
	resp, errDo := c.http.Do(req)
	if errDo != nil {
		return errDo
	}
	defer func() {
		if errClose := resp.Body.Close(); errClose != nil {
			_ = errClose
		}
	}()
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		_, _ = io.Copy(io.Discard, resp.Body)
		return nil
	}
	msg, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
	return fmt.Errorf("clickhouse HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(msg)))
}

// Ping checks connectivity and credentials.
func (c *Client) Ping(ctx context.Context) error {
	return c.do(ctx, c.endpoint("SELECT 1", false), nil, false)
}

// Exec runs a statement without a database qualifier (used for CREATE DATABASE).
func (c *Client) Exec(ctx context.Context, statement string) error {
	return c.do(ctx, c.endpoint("", false), strings.NewReader(statement), false)
}

// ExecInDatabase runs a statement with the configured database selected.
func (c *Client) ExecInDatabase(ctx context.Context, statement string) error {
	return c.do(ctx, c.endpoint("", true), strings.NewReader(statement), false)
}

// InsertJSONEachRow inserts a gzip-compressed JSONEachRow payload into table.
func (c *Client) InsertJSONEachRow(ctx context.Context, table string, gzipped []byte) error {
	query := fmt.Sprintf("INSERT INTO %s FORMAT JSONEachRow", table)
	return c.do(ctx, c.endpoint(query, true), bytes.NewReader(gzipped), true)
}
