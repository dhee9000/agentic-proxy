package quota

import (
	"net/http"
	"testing"
	"time"
)

func TestWindowsFromSignalsClaude(t *testing.T) {
	now := time.Unix(1_765_000_000, 0).UTC()
	signals := map[string]string{
		"Anthropic-Ratelimit-Unified-5h-Utilization":       "0.42",
		"Anthropic-Ratelimit-Unified-5h-Reset":             "1765010000",
		"Anthropic-Ratelimit-Unified-5h-Status":            "allowed",
		"Anthropic-Ratelimit-Unified-7d-Utilization":       "0.9",
		"Anthropic-Ratelimit-Unified-7d-Reset":             "1765400000",
		"Anthropic-Ratelimit-Unified-7d_opus-Utilization":  "0.5",
		"Anthropic-Ratelimit-Unified-7d_opus-Reset":        "1765400000",
		"Anthropic-Ratelimit-Unified-Overage-Status":       "rejected",
		"Anthropic-Ratelimit-Unified-Representative-Claim": "five_hour",
		"Retry-After": "30",
	}
	windows := WindowsFromSignals("claude", signals, now)
	if len(windows) != 3 {
		t.Fatalf("windows = %#v, want 3", windows)
	}
	if windows[0].ID != WindowClaudeFiveHour || windows[0].Kind != KindSession || windows[0].UsedPercent != 42 {
		t.Fatalf("5h window = %#v", windows[0])
	}
	if windows[0].ResetsAt.Unix() != 1765010000 {
		t.Fatalf("5h reset = %v", windows[0].ResetsAt)
	}
	if windows[1].ID != WindowClaudeSevenDay || windows[1].UsedPercent != 90 || windows[1].Kind != KindWeekly {
		t.Fatalf("7d window = %#v", windows[1])
	}
	if windows[2].ID != "seven_day_opus" || windows[2].Model != "opus" || windows[2].UsedPercent != 50 {
		t.Fatalf("opus window = %#v", windows[2])
	}
}

func TestWindowsFromSignalsClaudeRejectedWithoutUtilization(t *testing.T) {
	windows := WindowsFromSignals("claude", map[string]string{
		"anthropic-ratelimit-unified-5h-status": "rejected",
		"anthropic-ratelimit-unified-5h-reset":  "1765010000",
	}, time.Now())
	if len(windows) != 1 || windows[0].UsedPercent != 100 {
		t.Fatalf("windows = %#v, want one exhausted 5h window", windows)
	}
}

func TestWindowsFromHeadersCodex(t *testing.T) {
	now := time.Unix(1_765_000_000, 0).UTC()
	headers := http.Header{}
	headers.Set("X-Codex-Primary-Used-Percent", "37.5")
	headers.Set("X-Codex-Primary-Window-Minutes", "300")
	headers.Set("X-Codex-Primary-Reset-After-Seconds", "3600")
	headers.Set("X-Codex-Secondary-Used-Percent", "80")
	headers.Set("X-Codex-Secondary-Window-Minutes", "10080")
	headers.Set("X-Codex-Secondary-Reset-At", "1765500000")
	headers.Set("X-Codex-Plan-Type", "pro")
	windows := WindowsFromHeaders("codex", headers, now)
	if len(windows) != 2 {
		t.Fatalf("windows = %#v", windows)
	}
	if windows[0].ID != WindowCodexPrimary || windows[0].Kind != KindSession || windows[0].UsedPercent != 37.5 {
		t.Fatalf("primary = %#v", windows[0])
	}
	if !windows[0].ResetsAt.Equal(now.Add(time.Hour)) {
		t.Fatalf("primary reset = %v, want now+1h", windows[0].ResetsAt)
	}
	if windows[1].ID != WindowCodexSecondary || windows[1].Kind != KindWeekly || windows[1].ResetsAt.Unix() != 1765500000 {
		t.Fatalf("secondary = %#v", windows[1])
	}
}

func TestWindowsFromSignalsIgnoresOtherProviders(t *testing.T) {
	if got := WindowsFromSignals("gemini", map[string]string{"x-codex-primary-used-percent": "1"}, time.Now()); got != nil {
		t.Fatalf("expected nil, got %#v", got)
	}
}
