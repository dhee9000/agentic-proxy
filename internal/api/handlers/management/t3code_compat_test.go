package management

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/MoeForge/moego/base64"
	"github.com/MoeForge/moego/json"
	"github.com/gin-gonic/gin"
	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
	coreauth "github.com/router-for-me/CLIProxyAPI/v8/sdk/cliproxy/auth"
)

// These tests pin the subset of the deprecated /v0/management API that T3 Code
// relies on for its "Usage providers -> Add hub" integration. agentic-proxy must
// keep these shapes stable across upstream merges. See
// docs/agentic-proxy/t3code-hub-contract.md for the derivation.

func t3TestIDToken(t *testing.T, accountID, planType string) string {
	t.Helper()
	header := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"none","typ":"JWT"}`))
	payload := base64.RawURLEncoding.EncodeToString([]byte(
		`{"email":"codex@example.com","https://api.openai.com/auth":{"chatgpt_account_id":"` + accountID + `","chatgpt_plan_type":"` + planType + `"}}`))
	return header + "." + payload + ".sig"
}

func t3TestHandler(t *testing.T) (*Handler, *coreauth.Manager) {
	t.Helper()
	t.Setenv("MANAGEMENT_PASSWORD", "")
	authDir := t.TempDir()
	manager := coreauth.NewManager(nil, nil, nil)

	write := func(name, content string) string {
		path := filepath.Join(authDir, name)
		if errWrite := os.WriteFile(path, []byte(content), 0o600); errWrite != nil {
			t.Fatalf("write %s: %v", name, errWrite)
		}
		return path
	}

	claudePath := write("claude-a.json", `{"type":"claude","email":"claude@example.com","access_token":"claude-token"}`)
	codexPath := write("codex-a.json", `{"type":"codex","email":"codex@example.com","access_token":"codex-token"}`)
	disabledPath := write("codex-b.json", `{"type":"codex","email":"bench@example.com","disabled":true}`)

	auths := []*coreauth.Auth{
		{
			ID: "claude-a.json", Index: "idx-claude-a", FileName: "claude-a.json", Provider: "claude",
			Status:     coreauth.StatusActive,
			Attributes: map[string]string{"path": claudePath},
			Metadata:   map[string]any{"email": "claude@example.com", "access_token": "claude-token"},
		},
		{
			ID: "codex-a.json", Index: "idx-codex-a", FileName: "codex-a.json", Provider: "codex",
			Status:     coreauth.StatusActive,
			Attributes: map[string]string{"path": codexPath},
			Metadata: map[string]any{
				"email":        "codex@example.com",
				"access_token": "codex-token",
				"id_token":     t3TestIDToken(t, "acct-123", "pro"),
			},
		},
		{
			ID: "codex-b.json", Index: "idx-codex-b", FileName: "codex-b.json", Provider: "codex",
			Status:     coreauth.StatusDisabled,
			Disabled:   true,
			Attributes: map[string]string{"path": disabledPath},
			Metadata:   map[string]any{"email": "bench@example.com"},
		},
	}
	for _, auth := range auths {
		if _, errRegister := manager.Register(context.Background(), auth); errRegister != nil {
			t.Fatalf("register %s: %v", auth.ID, errRegister)
		}
	}
	return NewHandlerWithoutConfigFilePath(&config.Config{AuthDir: authDir}, manager), manager
}

func t3Do(t *testing.T, handle gin.HandlerFunc, method, target, body string) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	var reader *strings.Reader
	if body != "" {
		reader = strings.NewReader(body)
		ctx.Request = httptest.NewRequest(method, target, reader)
		ctx.Request.Header.Set("Content-Type", "application/json")
	} else {
		ctx.Request = httptest.NewRequest(method, target, nil)
	}
	handle(ctx)
	var payload map[string]any
	if recorder.Body.Len() > 0 {
		if errDecode := json.Unmarshal(recorder.Body.Bytes(), &payload); errDecode != nil {
			t.Fatalf("decode %s %s: %v (body=%s)", method, target, errDecode, recorder.Body.String())
		}
	}
	return recorder, payload
}

func TestT3CodeCompatAuthFilesShape(t *testing.T) {
	handler, _ := t3TestHandler(t)

	recorder, payload := t3Do(t, handler.ListAuthFiles, http.MethodGet, "/v0/management/auth-files", "")
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", recorder.Code, recorder.Body.String())
	}
	files, ok := payload["files"].([]any)
	if !ok || len(files) != 3 {
		t.Fatalf("files = %#v, want 3 entries", payload["files"])
	}

	byID := map[string]map[string]any{}
	for _, raw := range files {
		entry, _ := raw.(map[string]any)
		id, _ := entry["id"].(string)
		if id == "" {
			t.Fatalf("entry missing string id: %#v", entry)
		}
		if _, ok := entry["auth_index"].(string); !ok {
			t.Fatalf("entry %s missing string auth_index: %#v", id, entry)
		}
		if _, ok := entry["provider"].(string); !ok {
			t.Fatalf("entry %s missing string provider: %#v", id, entry)
		}
		byID[id] = entry
	}

	claude := byID["claude-a.json"]
	if claude["provider"] != "claude" || claude["email"] != "claude@example.com" {
		t.Fatalf("claude entry = %#v", claude)
	}
	if disabled, _ := claude["disabled"].(bool); disabled {
		t.Fatalf("claude entry should not be disabled: %#v", claude)
	}

	codex := byID["codex-a.json"]
	if codex["provider"] != "codex" || codex["auth_index"] != "idx-codex-a" {
		t.Fatalf("codex entry = %#v", codex)
	}
	claims, _ := codex["id_token"].(map[string]any)
	if claims["chatgpt_account_id"] != "acct-123" || claims["plan_type"] != "pro" {
		t.Fatalf("codex id_token claims = %#v, want chatgpt_account_id and plan_type", claims)
	}

	bench := byID["codex-b.json"]
	if disabled, _ := bench["disabled"].(bool); !disabled {
		t.Fatalf("benched entry should report disabled=true: %#v", bench)
	}
}

func TestT3CodeCompatAuthFileModelsShape(t *testing.T) {
	handler, _ := t3TestHandler(t)

	recorder, payload := t3Do(t, handler.GetAuthFileModels, http.MethodGet, "/v0/management/auth-files/models?name=claude-a.json", "")
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", recorder.Code, recorder.Body.String())
	}
	if _, ok := payload["models"].([]any); !ok {
		t.Fatalf("models must be an array: %#v", payload)
	}

	recorder, _ = t3Do(t, handler.GetAuthFileModels, http.MethodGet, "/v0/management/auth-files/models", "")
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("missing name status = %d, want 400", recorder.Code)
	}
}

func TestT3CodeCompatAPICallSubstitutesToken(t *testing.T) {
	handler, _ := t3TestHandler(t)

	var gotAuth, gotBeta, gotBody string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		gotBeta = r.Header.Get("Anthropic-Beta")
		buf := make([]byte, 256)
		n, _ := r.Body.Read(buf)
		gotBody = string(buf[:n])
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"five_hour":{"utilization":42,"resets_at":"2026-12-05T10:00:00Z"}}`))
	}))
	defer upstream.Close()

	body := `{"auth_index":"idx-claude-a","method":"POST","url":"` + upstream.URL + `/api/oauth/usage",` +
		`"header":{"Authorization":"Bearer $TOKEN$","anthropic-beta":"oauth-2025-04-20"},"data":"{\"x\":1}"}`
	recorder, payload := t3Do(t, handler.APICall, http.MethodPost, "/v0/management/api-call", body)
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", recorder.Code, recorder.Body.String())
	}
	if gotAuth != "Bearer claude-token" {
		t.Fatalf("upstream Authorization = %q, want substituted token", gotAuth)
	}
	if gotBeta != "oauth-2025-04-20" {
		t.Fatalf("upstream anthropic-beta = %q", gotBeta)
	}
	if gotBody != `{"x":1}` {
		t.Fatalf("upstream body = %q, want raw data string", gotBody)
	}
	statusCode, _ := payload["status_code"].(float64)
	if int(statusCode) != http.StatusOK {
		t.Fatalf("status_code = %v, want 200", payload["status_code"])
	}
	respBody, _ := payload["body"].(string)
	if !strings.Contains(respBody, `"utilization":42`) {
		t.Fatalf("body = %q, want raw upstream body string", respBody)
	}
}

func TestT3CodeCompatAPICallUnknownAuthIndex(t *testing.T) {
	handler, _ := t3TestHandler(t)
	body := `{"auth_index":"idx-missing","method":"GET","url":"http://127.0.0.1:1/x","header":{"Authorization":"Bearer $TOKEN$"}}`
	recorder, _ := t3Do(t, handler.APICall, http.MethodPost, "/v0/management/api-call", body)
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400 when $TOKEN$ cannot be resolved", recorder.Code)
	}
}

func TestT3CodeCompatResetQuota(t *testing.T) {
	handler, _ := t3TestHandler(t)

	recorder, payload := t3Do(t, handler.ResetQuota, http.MethodPost, "/v0/management/reset-quota", `{"auth_index":"idx-codex-a"}`)
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", recorder.Code, recorder.Body.String())
	}
	if payload["auth_index"] != "idx-codex-a" {
		t.Fatalf("payload = %#v", payload)
	}

	recorder, _ = t3Do(t, handler.ResetQuota, http.MethodPost, "/v0/management/reset-quota", `{"auth_index":"idx-missing"}`)
	if recorder.Code != http.StatusNotFound {
		t.Fatalf("unknown auth status = %d, want 404", recorder.Code)
	}
}
