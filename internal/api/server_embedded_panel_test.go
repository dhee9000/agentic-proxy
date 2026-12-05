package api

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/router-for-me/CLIProxyAPI/v8/internal/config"
)

func TestEmbeddedManagementPanelServed(t *testing.T) {
	cfg := &config.Config{}
	cfg.RemoteManagement.EmbeddedPanel = true
	html := []byte("<!doctype html><title>agentic-proxy</title>")
	server := NewServer(cfg, nil, nil, filepath.Join(t.TempDir(), "config.yaml"), WithEmbeddedManagementPanel(html))

	rec := httptest.NewRecorder()
	server.engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/management.html", nil))
	if rec.Code != http.StatusOK || rec.Body.String() != string(html) {
		t.Fatalf("status=%d body=%q", rec.Code, rec.Body.String())
	}
	if ct := rec.Header().Get("Content-Type"); ct != "text/html; charset=utf-8" {
		t.Fatalf("content-type = %q", ct)
	}

	server.cfg.RemoteManagement.DisableControlPanel = true
	rec = httptest.NewRecorder()
	server.engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/management.html", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("disabled panel status = %d, want 404", rec.Code)
	}
}
