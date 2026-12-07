package clickhouse

import (
	"context"
	"net/url"
	"os"
	"testing"
	"time"
)

// TestQueriesAgainstLiveClickHouse runs every allowlisted query against a real
// server so SQL syntax is validated. Opt-in: set AGENTIC_CH_TEST_URL (and
// optionally AGENTIC_CH_TEST_USER / AGENTIC_CH_TEST_PASSWORD / AGENTIC_CH_TEST_DB).
func TestQueriesAgainstLiveClickHouse(t *testing.T) {
	target := os.Getenv("AGENTIC_CH_TEST_URL")
	if target == "" {
		t.Skip("AGENTIC_CH_TEST_URL not set")
	}
	db := os.Getenv("AGENTIC_CH_TEST_DB")
	if db == "" {
		db = defaultDatabase
	}
	client := NewClient(Settings{URL: target, Database: db, Username: os.Getenv("AGENTIC_CH_TEST_USER"), Password: os.Getenv("AGENTIC_CH_TEST_PASSWORD")})
	now := time.Now()
	cases := []struct {
		name  string
		query string
	}{
		{"requests", "period=30d&limit=3&status=2xx&client=claude-code"},
		{"requests", "period=30d&limit=3&cursor=" + url.QueryEscape(now.Format(time.RFC3339)+"|zzzz")},
		{"insights_summary", "period=7d"},
		{"insights_series", "period=7d"},
		{"insights_breakdown", "period=7d&by=model"},
		{"insights_breakdown", "period=7d&by=status"},
		{"insights_failures", "period=30d"},
	}
	var sampleID string
	for _, tc := range cases {
		values, _ := url.ParseQuery(tc.query)
		in, errParse := ParseQueryInput(tc.name, values, now)
		if errParse != nil {
			t.Fatalf("%s: parse: %v", tc.name, errParse)
		}
		q, errBuild := BuildQuery(in)
		if errBuild != nil {
			t.Fatalf("%s: build: %v", tc.name, errBuild)
		}
		rows, errRows := client.QueryRows(context.Background(), q)
		if errRows != nil {
			t.Fatalf("%s (%s): %v\nSQL: %s", tc.name, tc.query, errRows, q.SQL)
		}
		t.Logf("%s (%s): %d rows", tc.name, tc.query, len(rows))
		if tc.name == "requests" && len(rows) > 0 && sampleID == "" {
			sampleID = asString(rows[0]["request_id"])
		}
	}
	if sampleID != "" {
		q, _ := BuildQuery(QueryInput{Name: "request", ID: sampleID})
		rows, errRows := client.QueryRows(context.Background(), q)
		if errRows != nil || len(rows) != 1 {
			t.Fatalf("request detail: %v (%d rows)", errRows, len(rows))
		}
	}
}
