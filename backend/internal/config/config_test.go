package config

import (
	"os"
	"path/filepath"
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

func unsetEnv(t *testing.T, keys ...string) {
	t.Helper()
	type saved struct {
		val string
		ok  bool
	}
	prev := make(map[string]saved, len(keys))
	for _, k := range keys {
		v, ok := os.LookupEnv(k)
		prev[k] = saved{val: v, ok: ok}
		if err := os.Unsetenv(k); err != nil {
			t.Fatalf("unset %s: %v", k, err)
		}
	}
	t.Cleanup(func() {
		for k, s := range prev {
			if s.ok {
				_ = os.Setenv(k, s.val)
			} else {
				_ = os.Unsetenv(k)
			}
		}
	})
}

func unsetAllConfigEnv(t *testing.T) {
	t.Helper()
	unsetEnv(t,
		"PORT",
		"LISTEN_HOST",
		"NEO4J_URI",
		"NEO4J_USERNAME",
		"NEO4J_PASSWORD",
		"NEO4J_DATABASE",
		"REMOTE_CATALOG_URL",
		"LLM_API_KEY",
		"LLM_BASE_URL",
		"LLM_MODEL",
		"GEMINI_API_KEY",
		"GEMINI_API_URL",
		"GEMINI_MODEL",
		"AGENT_TIMEOUT_SECONDS",
		"AGENT_MAX_TOOL_ROUNDS",
		"AGENT_RATE_LIMIT_PER_MIN",
		"ENV_FILE",
		"APP_ENV", "LLM_THINKING", "LLM_MAX_TOKENS", "LLM_MAX_RETRIES",
		"AGENT_USAGE_FILE", "AGENT_MAX_CONCURRENT", "AGENT_MAX_TOOL_CALLS",
		"AGENT_MAX_TOOLS_PER_ROUND", "AGENT_DAILY_MODEL_CALL_LIMIT",
	)
}

func writeTestFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
}

func TestLoadFromDotEnv(t *testing.T) {
	unsetAllConfigEnv(t)
	dir := t.TempDir()
	t.Chdir(dir)

	content := "\uFEFF# leading comment\n" +
		"\n" +
		"NEO4J_PASSWORD=p@ss#123\n" +
		"export   LLM_API_KEY=\"sk-\\\"test\\\"\\\\key\"\n" +
		"LLM_BASE_URL=https://api.example.com/v1 # inline comment\n" +
		"LLM_MODEL='custom-model#v1' # trailing comment\n" +
		"AGENT_MAX_TOOL_ROUNDS=7\n"
	writeTestFile(t, filepath.Join(dir, ".env"), content)

	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Neo4jPassword != "p@ss#123" {
		t.Fatalf("expected Neo4jPassword p@ss#123, got %q", cfg.Neo4jPassword)
	}
	if cfg.LLMAPIKey != `sk-"test"\key` {
		t.Fatalf("unexpected LLMAPIKey: %q", cfg.LLMAPIKey)
	}
	if cfg.LLMBaseURL != "https://api.example.com/v1" {
		t.Fatalf("unexpected LLMBaseURL: %q", cfg.LLMBaseURL)
	}
	if cfg.LLMModel != "custom-model#v1" {
		t.Fatalf("unexpected LLMModel: %q", cfg.LLMModel)
	}
	if cfg.AgentMaxToolRounds != 7 {
		t.Fatalf("unexpected AgentMaxToolRounds: %d", cfg.AgentMaxToolRounds)
	}
}

func TestLoadDotEnvPrecedence(t *testing.T) {
	unsetAllConfigEnv(t)
	dir := t.TempDir()
	t.Chdir(dir)

	writeTestFile(t, filepath.Join(dir, ".env"), "NEO4J_PASSWORD=from-env\nLLM_API_KEY=key-from-env\nLLM_MODEL=model-from-env\nPORT=8081\n")
	writeTestFile(t, filepath.Join(dir, ".env.local"), "LLM_API_KEY=key-from-local\nPORT=8082\n")

	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Port != "8082" || cfg.LLMAPIKey != "key-from-local" || cfg.LLMModel != "model-from-env" || cfg.Neo4jPassword != "from-env" {
		t.Fatalf("unexpected precedence result: %+v", cfg)
	}

	t.Setenv("PORT", "9090")
	t.Setenv("LLM_API_KEY", "")
	cfg, err = Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Port != "9090" {
		t.Fatalf("expected process env PORT=9090, got %q", cfg.Port)
	}
	if cfg.LLMAPIKey != "" {
		t.Fatalf("expected explicit empty process env LLM_API_KEY to override .env.local, got %q", cfg.LLMAPIKey)
	}
}

func TestLoadCustomEnvFile(t *testing.T) {
	unsetAllConfigEnv(t)
	dir := t.TempDir()
	t.Chdir(dir)

	writeTestFile(t, filepath.Join(dir, ".env"), "NEO4J_PASSWORD=default-pass\nLLM_API_KEY=default-key\n")
	customPath := filepath.Join(dir, "custom.env")
	writeTestFile(t, customPath, "NEO4J_PASSWORD=custom-pass\nLLM_API_KEY=custom-key\n")

	t.Setenv("ENV_FILE", customPath)
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Neo4jPassword != "custom-pass" || cfg.LLMAPIKey != "custom-key" {
		t.Fatalf("expected values from ENV_FILE, got %+v", cfg)
	}

	t.Setenv("ENV_FILE", filepath.Join(dir, "missing.env"))
	if _, err := Load(); err == nil {
		t.Fatal("expected error when ENV_FILE does not exist")
	}
}

func TestLoadDotEnvSyntaxError(t *testing.T) {
	cases := []struct {
		name    string
		content string
		secret  string
	}{
		{
			name:    "missing equals",
			content: "BADLINE_SECRET_VALUE\n",
			secret:  "BADLINE_SECRET_VALUE",
		},
		{
			name:    "unterminated double quote",
			content: "LLM_API_KEY=\"unterminated_secret_token\n",
			secret:  "unterminated_secret_token",
		},
		{
			name:    "unterminated single quote",
			content: "LLM_API_KEY='unterminated_secret_token\n",
			secret:  "unterminated_secret_token",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			unsetAllConfigEnv(t)
			dir := t.TempDir()
			t.Chdir(dir)
			writeTestFile(t, filepath.Join(dir, ".env"), tc.content)

			_, err := Load()
			if err == nil {
				t.Fatalf("expected syntax error for %s", tc.name)
			}
			if strings.Contains(err.Error(), tc.secret) {
				t.Fatalf("error message leaked env file secret: %v", err)
			}
		})
	}
}

func TestLoadGeminiFallbackFromDotEnv(t *testing.T) {
	unsetAllConfigEnv(t)
	dir := t.TempDir()
	t.Chdir(dir)

	writeTestFile(t, filepath.Join(dir, ".env"), "NEO4J_PASSWORD=secret\nGEMINI_API_KEY=dotenv-gemini-key\nLLM_MODEL=gemini-2.5-pro\n")
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.LLMAPIKey != "dotenv-gemini-key" ||
		cfg.LLMBaseURL != "https://generativelanguage.googleapis.com/v1beta/openai" ||
		cfg.LLMModel != "gemini-2.5-pro" {
		t.Fatalf("unexpected Gemini fallback config from .env: %+v", cfg)
	}
}

func TestProductionGuards(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	t.Setenv("NEO4J_PASSWORD", "secret")
	t.Setenv("REMOTE_CATALOG_URL", "https://catalog.example.test")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "REMOTE_CATALOG_URL") {
		t.Fatalf("missing production guard: %v", err)
	}
	t.Setenv("REMOTE_CATALOG_URL", "")
	t.Setenv("LLM_API_KEY", "secret")
	t.Setenv("LLM_BASE_URL", "http://provider.example.test/v1")
	if _, err := Load(); err == nil {
		t.Fatal("production must require HTTPS")
	}
	t.Setenv("LLM_BASE_URL", "https://provider.example.test/v1?key=private")
	if _, err := Load(); err == nil || strings.Contains(err.Error(), "private") {
		t.Fatalf("unsafe URL validation: %v", err)
	}
	t.Setenv("LLM_BASE_URL", "https://provider.example.test/v1")
	for _, key := range []string{"LLM_MAX_TOKENS", "AGENT_MAX_CONCURRENT", "AGENT_MAX_TOOL_CALLS", "AGENT_MAX_TOOLS_PER_ROUND", "AGENT_DAILY_MODEL_CALL_LIMIT"} {
		t.Setenv(key, "0")
		if _, err := Load(); err == nil || !strings.Contains(err.Error(), key) {
			t.Fatalf("missing %s validation: %v", key, err)
		}
		t.Setenv(key, "")
	}
}

func TestProductionSettingsFromDotEnv(t *testing.T) {
	unsetAllConfigEnv(t)
	t.Chdir(t.TempDir())
	writeTestFile(t, ".env", "APP_ENV=production\nNEO4J_PASSWORD=test\nLLM_API_KEY=test\nLLM_BASE_URL=https://provider.example.test/v1\nLLM_MAX_TOKENS=1024\nLLM_MAX_RETRIES=1\nLLM_THINKING=disabled\nAGENT_MAX_CONCURRENT=2\nAGENT_MAX_TOOL_CALLS=6\nAGENT_MAX_TOOLS_PER_ROUND=3\nAGENT_DAILY_MODEL_CALL_LIMIT=100\nAGENT_USAGE_FILE=/tmp/agent-usage.json\n")
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.AppEnv != "production" || cfg.LLMMaxTokens != 1024 || cfg.LLMMaxRetries != 1 || cfg.LLMThinking != "disabled" || cfg.AgentMaxConcurrent != 2 || cfg.AgentMaxToolCalls != 6 || cfg.AgentMaxToolsPerRound != 3 || cfg.AgentDailyModelCallLimit != 100 || cfg.AgentUsageFile != "/tmp/agent-usage.json" {
		t.Fatal("production settings were not loaded from dotenv")
	}
}

func TestSystemdEnvironmentSkipsLocalFiles(t *testing.T) {
	unsetAllConfigEnv(t)
	t.Chdir(t.TempDir())
	writeTestFile(t, ".env", "invalid local file")
	t.Setenv("ENV_FILE", "/dev/null")
	t.Setenv("APP_ENV", "production")
	t.Setenv("NEO4J_PASSWORD", "test")
	t.Setenv("LLM_API_KEY", "test")
	t.Setenv("LLM_BASE_URL", "https://provider.example.test/v1")
	cfg, err := Load()
	if err != nil || cfg.AppEnv != "production" {
		t.Fatalf("systemd environment must be sufficient: %v", err)
	}
}
