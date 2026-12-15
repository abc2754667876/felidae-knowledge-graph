package config

import (
	"strings"
	"testing"
	"time"
)

func TestLoad(t *testing.T) {
	t.Setenv("PORT", "9090")
	t.Setenv("LISTEN_HOST", "127.0.0.1")
	t.Setenv("NEO4J_URI", "bolt://example.test:7687")
	t.Setenv("NEO4J_USERNAME", "reader")
	t.Setenv("NEO4J_PASSWORD", "secret")
	t.Setenv("NEO4J_DATABASE", "cats")
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Port != "9090" || cfg.ListenHost != "127.0.0.1" || cfg.Neo4jURI != "bolt://example.test:7687" || cfg.Neo4jUsername != "reader" || cfg.Neo4jPassword != "secret" || cfg.Neo4jDatabase != "cats" {
		t.Fatalf("unexpected configuration: %+v", cfg)
	}
	if cfg.LLMAPIKey != "" || cfg.LLMBaseURL != "https://api.openai.com/v1" || cfg.LLMModel != "gpt-4o-mini" ||
		cfg.AgentTimeout != 90*time.Second || cfg.AgentMaxToolRounds != 4 || cfg.AgentRateLimitPerMin != 10 {
		t.Fatalf("unexpected default agent configuration: %+v", cfg)
	}
}

func TestLoadAgentOverridesAndValidation(t *testing.T) {
	t.Setenv("NEO4J_PASSWORD", "secret")
	t.Setenv("LLM_API_KEY", "test-key")
	t.Setenv("LLM_BASE_URL", "https://api.deepseek.com/v1")
	t.Setenv("LLM_MODEL", "deepseek-chat")
	t.Setenv("AGENT_TIMEOUT_SECONDS", "60")
	t.Setenv("AGENT_MAX_TOOL_ROUNDS", "6")
	t.Setenv("AGENT_RATE_LIMIT_PER_MIN", "20")
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.LLMAPIKey != "test-key" || cfg.LLMBaseURL != "https://api.deepseek.com/v1" || cfg.LLMModel != "deepseek-chat" ||
		cfg.AgentTimeout != 60*time.Second || cfg.AgentMaxToolRounds != 6 || cfg.AgentRateLimitPerMin != 20 {
		t.Fatalf("unexpected agent overrides: %+v", cfg)
	}

	for _, tc := range []struct {
		key, val string
	}{
		{"AGENT_TIMEOUT_SECONDS", "0"},
		{"AGENT_MAX_TOOL_ROUNDS", "11"},
		{"AGENT_RATE_LIMIT_PER_MIN", "abc"},
	} {
		t.Setenv(tc.key, tc.val)
		if _, err := Load(); err == nil || !strings.Contains(err.Error(), tc.key) {
			t.Fatalf("expected %s error, got %v", tc.key, err)
		}
		t.Setenv(tc.key, "")
	}
}

func TestLoadRejectsInvalidPortAndMissingPassword(t *testing.T) {
	t.Setenv("NEO4J_PASSWORD", "secret")
	t.Setenv("PORT", "65536")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "PORT") {
		t.Fatalf("expected port error, got %v", err)
	}
	t.Setenv("PORT", "8080")
	t.Setenv("NEO4J_PASSWORD", "")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "NEO4J_PASSWORD") {
		t.Fatalf("expected password error, got %v", err)
	}
	t.Setenv("REMOTE_CATALOG_URL", "https://felidae-api.zhuanzhugk.com")
	if cfg, err := Load(); err != nil || cfg.RemoteCatalogURL != "https://felidae-api.zhuanzhugk.com" {
		t.Fatalf("expected REMOTE_CATALOG_URL to bypass NEO4J_PASSWORD requirement, got cfg=%+v err=%v", cfg, err)
	}
}

func TestLoadGeminiFallback(t *testing.T) {
	t.Setenv("NEO4J_PASSWORD", "secret")
	t.Setenv("LLM_API_KEY", "")
	t.Setenv("LLM_BASE_URL", "")
	t.Setenv("LLM_MODEL", "")
	t.Setenv("GEMINI_API_KEY", "test-gemini-key")
	t.Setenv("GEMINI_API_URL", "")
	t.Setenv("GEMINI_MODEL", "gemini-3.5-flash-lite")

	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.LLMAPIKey != "test-gemini-key" ||
		cfg.LLMBaseURL != "https://generativelanguage.googleapis.com/v1beta/openai" ||
		cfg.LLMModel != "gemini-3.5-flash-lite" {
		t.Fatalf("unexpected Gemini fallback config: %+v", cfg)
	}

	t.Setenv("GEMINI_API_URL", "https://proxy.example.test/v1")
	cfg, err = Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.LLMBaseURL != "https://proxy.example.test/v1" {
		t.Fatalf("expected custom GEMINI_API_URL preserved, got %q", cfg.LLMBaseURL)
	}
}
