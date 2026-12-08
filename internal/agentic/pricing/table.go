package pricing

// Static list-price table, USD per million tokens. Edit this file when a
// provider publishes new prices; bump AsOf when you do. Patterns are matched
// against a normalised model name (lowercase, dots turned into dashes), as a
// prefix or as a glob when they contain '*'. The longest matching pattern
// wins, so family fallbacks ("claude-opus-") sit below exact rows.
//
// Zero means the provider does not bill that bucket separately: Gemini bills
// explicit cache storage per hour rather than per write token, OpenAI and
// most OpenAI-compatible APIs have no cache write charge, and models without
// a prompt cache have no cache read discount.
//
// Rows marked "assumed" carry the price of the nearest published sibling
// because the model was released after the table's sources were checked.

const (
	// AsOf is the date the published list prices below were last checked.
	AsOf = "2026-12-08"
	// Source names where the list prices come from.
	Source = "Provider list prices (Anthropic, OpenAI, Google AI, Moonshot, xAI, DeepSeek, Alibaba Cloud); subscription credentials are quota-billed, so their cost is a list-price equivalent."
)

var defaultTable = []Entry{
	// Anthropic (first-party API). Cache write is the 5-minute price (1.25x input).
	{Pattern: "claude-fable-5-2", Price: Price{Input: 8, Output: 40, CacheRead: 0.20, CacheWrite: 10}},
	{Pattern: "claude-mythos-5-2", Price: Price{Input: 8, Output: 40, CacheRead: 0.20, CacheWrite: 10}},
	{Pattern: "claude-fable-5-1", Price: Price{Input: 10, Output: 50, CacheRead: 0.25, CacheWrite: 12.5}},
	{Pattern: "claude-mythos-5-1", Price: Price{Input: 10, Output: 50, CacheRead: 0.25, CacheWrite: 12.5}},
	{Pattern: "claude-fable-5", Price: Price{Input: 10, Output: 50, CacheRead: 1, CacheWrite: 12.5}},
	{Pattern: "claude-mythos-5", Price: Price{Input: 10, Output: 50, CacheRead: 1, CacheWrite: 12.5}},
	{Pattern: "claude-5-fable", Price: Price{Input: 10, Output: 50, CacheRead: 1, CacheWrite: 12.5}},
	{Pattern: "claude-fable-", Price: Price{Input: 10, Output: 50, CacheRead: 1, CacheWrite: 12.5}},
	{Pattern: "claude-opus-5-5", Price: Price{Input: 4, Output: 20, CacheRead: 0.20, CacheWrite: 5}},
	{Pattern: "claude-opus-5", Price: Price{Input: 5, Output: 25, CacheRead: 0.50, CacheWrite: 6.25}},
	{Pattern: "claude-opus-4-8", Price: Price{Input: 5, Output: 25, CacheRead: 0.50, CacheWrite: 6.25}},
	{Pattern: "claude-opus-4-7", Price: Price{Input: 5, Output: 25, CacheRead: 0.50, CacheWrite: 6.25}},
	{Pattern: "claude-opus-4-6", Price: Price{Input: 5, Output: 25, CacheRead: 0.50, CacheWrite: 6.25}},
	{Pattern: "claude-opus-4-5", Price: Price{Input: 5, Output: 25, CacheRead: 0.50, CacheWrite: 6.25}},
	{Pattern: "claude-opus-4-1", Price: Price{Input: 15, Output: 75, CacheRead: 1.50, CacheWrite: 18.75}},
	{Pattern: "claude-opus-4", Price: Price{Input: 15, Output: 75, CacheRead: 1.50, CacheWrite: 18.75}},
	{Pattern: "claude-opus-", Price: Price{Input: 5, Output: 25, CacheRead: 0.50, CacheWrite: 6.25}},
	{Pattern: "claude-sonnet-5-5", Price: Price{Input: 2, Output: 10, CacheRead: 0.10, CacheWrite: 2.5}},
	{Pattern: "claude-sonnet-5", Price: Price{Input: 2, Output: 10, CacheRead: 0.20, CacheWrite: 2.5}},
	{Pattern: "claude-sonnet-4-6", Price: Price{Input: 3, Output: 15, CacheRead: 0.30, CacheWrite: 3.75}},
	{Pattern: "claude-sonnet-4-5", Price: Price{Input: 3, Output: 15, CacheRead: 0.30, CacheWrite: 3.75}},
	{Pattern: "claude-sonnet-4", Price: Price{Input: 3, Output: 15, CacheRead: 0.30, CacheWrite: 3.75}},
	{Pattern: "claude-sonnet-", Price: Price{Input: 3, Output: 15, CacheRead: 0.30, CacheWrite: 3.75}},
	{Pattern: "claude-3-7-sonnet", Price: Price{Input: 3, Output: 15, CacheRead: 0.30, CacheWrite: 3.75}},
	{Pattern: "claude-3-5-sonnet", Price: Price{Input: 3, Output: 15, CacheRead: 0.30, CacheWrite: 3.75}},
	{Pattern: "claude-haiku-5-5", Price: Price{Input: 0.10, Output: 0.50, CacheRead: 0.01, CacheWrite: 0.125}},
	{Pattern: "claude-haiku-4-5", Price: Price{Input: 1, Output: 5, CacheRead: 0.10, CacheWrite: 1.25}},
	{Pattern: "claude-haiku-", Price: Price{Input: 1, Output: 5, CacheRead: 0.10, CacheWrite: 1.25}},
	{Pattern: "claude-3-5-haiku", Price: Price{Input: 0.80, Output: 4, CacheRead: 0.08, CacheWrite: 1}},

	// OpenAI (Codex and API). Cache read is 10% of input; no cache write charge.
	{Pattern: "gpt-5-4-mini", Price: Price{Input: 0.75, Output: 4.5, CacheRead: 0.075}},
	{Pattern: "gpt-5-4", Price: Price{Input: 2.5, Output: 15, CacheRead: 0.25}},
	{Pattern: "gpt-5-5", Price: Price{Input: 2.5, Output: 15, CacheRead: 0.25}}, // assumed = gpt-5.4
	{Pattern: "gpt-5-6", Price: Price{Input: 2.5, Output: 15, CacheRead: 0.25}}, // assumed = gpt-5.4
	{Pattern: "gpt-5-3", Price: Price{Input: 1.75, Output: 14, CacheRead: 0.175}},
	{Pattern: "gpt-5-2", Price: Price{Input: 1.75, Output: 14, CacheRead: 0.175}},
	{Pattern: "gpt-5-1-codex-mini", Price: Price{Input: 0.25, Output: 2, CacheRead: 0.025}},
	{Pattern: "gpt-5-1", Price: Price{Input: 1.25, Output: 10, CacheRead: 0.125}},
	{Pattern: "gpt-5-codex", Price: Price{Input: 1.25, Output: 10, CacheRead: 0.125}},
	{Pattern: "gpt-5-mini", Price: Price{Input: 0.25, Output: 2, CacheRead: 0.025}},
	{Pattern: "gpt-5-nano", Price: Price{Input: 0.05, Output: 0.40, CacheRead: 0.005}},
	{Pattern: "gpt-5-pro", Price: Price{Input: 15, Output: 120}},
	{Pattern: "gpt-5", Price: Price{Input: 1.25, Output: 10, CacheRead: 0.125}},
	{Pattern: "gpt-6", Price: Price{Input: 2.5, Output: 15, CacheRead: 0.25}}, // assumed = gpt-5.4
	{Pattern: "codex-mini", Price: Price{Input: 1.5, Output: 6, CacheRead: 0.375}},
	{Pattern: "codex-", Price: Price{Input: 1.25, Output: 10, CacheRead: 0.125}}, // assumed = gpt-5-codex
	{Pattern: "gpt-4-1-mini", Price: Price{Input: 0.40, Output: 1.60, CacheRead: 0.10}},
	{Pattern: "gpt-4-1-nano", Price: Price{Input: 0.10, Output: 0.40, CacheRead: 0.025}},
	{Pattern: "gpt-4-1", Price: Price{Input: 2, Output: 8, CacheRead: 0.50}},
	{Pattern: "gpt-4o-mini", Price: Price{Input: 0.15, Output: 0.60, CacheRead: 0.075}},
	{Pattern: "gpt-4o", Price: Price{Input: 2.5, Output: 10, CacheRead: 1.25}},
	{Pattern: "gpt-oss-120b", Price: Price{Input: 0.15, Output: 0.60}},
	{Pattern: "gpt-oss-20b", Price: Price{Input: 0.05, Output: 0.20}},
	{Pattern: "o1-mini", Price: Price{Input: 1.10, Output: 4.40, CacheRead: 0.55}},
	{Pattern: "o1-pro", Price: Price{Input: 150, Output: 600}},
	{Pattern: "o1", Price: Price{Input: 15, Output: 60, CacheRead: 7.5}},
	{Pattern: "o3-mini", Price: Price{Input: 1.10, Output: 4.40, CacheRead: 0.55}},
	{Pattern: "o3-pro", Price: Price{Input: 20, Output: 80}},
	{Pattern: "o3", Price: Price{Input: 2, Output: 8, CacheRead: 0.50}},
	{Pattern: "o4-mini", Price: Price{Input: 1.10, Output: 4.40, CacheRead: 0.275}},

	// Google Gemini (AI Studio list, prompts up to 200k). Cache write is billed as storage, not per token.
	{Pattern: "gemini-2-5-pro", Price: Price{Input: 1.25, Output: 10, CacheRead: 0.31}},
	{Pattern: "gemini-2-5-flash-lite", Price: Price{Input: 0.10, Output: 0.40, CacheRead: 0.01}},
	{Pattern: "gemini-2-5-flash", Price: Price{Input: 0.30, Output: 2.50, CacheRead: 0.03}},
	{Pattern: "gemini-3-pro", Price: Price{Input: 2, Output: 12, CacheRead: 0.20}},
	{Pattern: "gemini-3-1-pro", Price: Price{Input: 2, Output: 12, CacheRead: 0.20}},
	{Pattern: "gemini-3-flash", Price: Price{Input: 0.50, Output: 3, CacheRead: 0.05}},
	{Pattern: "gemini-3-1-flash-lite", Price: Price{Input: 0.25, Output: 1.50, CacheRead: 0.025}},
	{Pattern: "gemini-*-flash-lite", Price: Price{Input: 0.25, Output: 1.50, CacheRead: 0.025}},
	{Pattern: "gemini-*-flash", Price: Price{Input: 0.50, Output: 3, CacheRead: 0.05}},
	{Pattern: "gemini-*-pro", Price: Price{Input: 2, Output: 12, CacheRead: 0.20}},
	{Pattern: "gemini-flash-lite-latest", Price: Price{Input: 0.25, Output: 1.50, CacheRead: 0.025}},
	{Pattern: "gemini-flash-latest", Price: Price{Input: 0.50, Output: 3, CacheRead: 0.05}},
	{Pattern: "gemini-pro-latest", Price: Price{Input: 2, Output: 12, CacheRead: 0.20}},
	{Pattern: "gemini-4-", Price: Price{Input: 2, Output: 12, CacheRead: 0.20}}, // assumed = gemini-3-pro
	{Pattern: "gemini-", Price: Price{Input: 2, Output: 12, CacheRead: 0.20}},

	// Moonshot Kimi.
	{Pattern: "kimi-k2-thinking", Price: Price{Input: 0.60, Output: 2.50, CacheRead: 0.15}},
	{Pattern: "kimi-k2-5", Price: Price{Input: 0.60, Output: 3, CacheRead: 0.10}},
	{Pattern: "kimi-k2", Price: Price{Input: 0.60, Output: 2.50, CacheRead: 0.15}},
	{Pattern: "kimi-k3", Price: Price{Input: 0.60, Output: 3, CacheRead: 0.10}}, // assumed = kimi-k2.5
	{Pattern: "kimi-", Price: Price{Input: 0.60, Output: 3, CacheRead: 0.10}},

	// xAI Grok. Image, video and voice models are billed per unit and stay unpriced.
	{Pattern: "grok-4-fast", Price: Price{Input: 0.20, Output: 0.50, CacheRead: 0.05}},
	{Pattern: "grok-4-1-fast", Price: Price{Input: 0.20, Output: 0.50, CacheRead: 0.05}},
	{Pattern: "grok-4", Price: Price{Input: 3, Output: 15, CacheRead: 0.75}},
	{Pattern: "grok-3-mini", Price: Price{Input: 0.30, Output: 0.50, CacheRead: 0.075}},
	{Pattern: "grok-3", Price: Price{Input: 3, Output: 15, CacheRead: 0.75}},
	{Pattern: "grok-code-fast", Price: Price{Input: 0.20, Output: 1.50, CacheRead: 0.02}},

	// DeepSeek.
	{Pattern: "deepseek-", Price: Price{Input: 0.28, Output: 0.42, CacheRead: 0.028}},

	// Alibaba Qwen (international list).
	{Pattern: "qwen3-max", Price: Price{Input: 1.20, Output: 6}},
	{Pattern: "qwen3-coder", Price: Price{Input: 1, Output: 5}},
	{Pattern: "qwen-turbo", Price: Price{Input: 0.05, Output: 0.20}},
	{Pattern: "qwen-plus", Price: Price{Input: 0.40, Output: 1.20}},
	{Pattern: "qwen", Price: Price{Input: 0.40, Output: 1.20}},

	// Zhipu GLM.
	{Pattern: "glm-", Price: Price{Input: 0.60, Output: 2.20, CacheRead: 0.11}},
}
