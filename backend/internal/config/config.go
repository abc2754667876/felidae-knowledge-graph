package config

import (
	"fmt"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Port                 string
	ListenHost           string
	Neo4jURI             string
	Neo4jUsername        string
	Neo4jPassword        string
	Neo4jDatabase        string
	ConnectTimeout       time.Duration
	ReadyTimeout         time.Duration
	RemoteCatalogURL     string
	LLMAPIKey            string
	LLMBaseURL           string
	LLMModel             string
	AgentTimeout         time.Duration
	AgentMaxToolRounds   int
	AgentRateLimitPerMin int
}

func Load() (Config, error) {
	fileEnv, err := loadEnvValues()
	if err != nil {
		return Config{}, err
	}
	env := envSource{fileEnv: fileEnv}

	cfg := Config{
		Port:                 envOrDefault(env, "PORT", "8080"),
		ListenHost:           env.get("LISTEN_HOST"),
		Neo4jURI:             envOrDefault(env, "NEO4J_URI", "bolt://localhost:7687"),
		Neo4jUsername:        envOrDefault(env, "NEO4J_USERNAME", "neo4j"),
		Neo4jPassword:        env.get("NEO4J_PASSWORD"),
		Neo4jDatabase:        envOrDefault(env, "NEO4J_DATABASE", "neo4j"),
		ConnectTimeout:       10 * time.Second,
		ReadyTimeout:         3 * time.Second,
		RemoteCatalogURL:     env.get("REMOTE_CATALOG_URL"),
		LLMAPIKey:            env.get("LLM_API_KEY"),
		LLMBaseURL:           envOrDefault(env, "LLM_BASE_URL", "https://api.openai.com/v1"),
		LLMModel:             envOrDefault(env, "LLM_MODEL", "gpt-4o-mini"),
		AgentTimeout:         90 * time.Second,
		AgentMaxToolRounds:   4,
		AgentRateLimitPerMin: 10,
	}

	if cfg.LLMAPIKey == "" {
		if geminiKey := env.get("GEMINI_API_KEY"); geminiKey != "" {
			cfg.LLMAPIKey = geminiKey
			if env.get("LLM_BASE_URL") == "" {
				geminiURL := strings.TrimRight(envOrDefault(env, "GEMINI_API_URL", "https://generativelanguage.googleapis.com/v1beta"), "/")
				if strings.HasSuffix(geminiURL, "/v1beta") {
					geminiURL += "/openai"
				}
				cfg.LLMBaseURL = geminiURL
			}
			if env.get("LLM_MODEL") == "" {
				cfg.LLMModel = envOrDefault(env, "GEMINI_MODEL", "gemini-2.5-flash")
			}
		}
	}

	port, err := strconv.Atoi(cfg.Port)
	if err != nil || port < 1 || port > 65535 {
		return Config{}, fmt.Errorf("PORT must be an integer between 1 and 65535")
	}
	if cfg.Neo4jPassword == "" && cfg.RemoteCatalogURL == "" {
		return Config{}, fmt.Errorf("NEO4J_PASSWORD is required")
	}
	if secs, err := envInt(env, "AGENT_TIMEOUT_SECONDS", 90, 5, 300); err != nil {
		return Config{}, err
	} else {
		cfg.AgentTimeout = time.Duration(secs) * time.Second
	}
	if rounds, err := envInt(env, "AGENT_MAX_TOOL_ROUNDS", 4, 1, 10); err != nil {
		return Config{}, err
	} else {
		cfg.AgentMaxToolRounds = rounds
	}
	if limit, err := envInt(env, "AGENT_RATE_LIMIT_PER_MIN", 10, 1, 1000); err != nil {
		return Config{}, err
	} else {
		cfg.AgentRateLimitPerMin = limit
	}
	return cfg, nil
}

func envInt(env envSource, key string, fallback, min, max int) (int, error) {
	raw := env.get(key)
	if raw == "" {
		return fallback, nil
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v < min || v > max {
		return 0, fmt.Errorf("%s must be an integer between %d and %d", key, min, max)
	}
	return v, nil
}

func envOrDefault(env envSource, key, fallback string) string {
	if value := env.get(key); value != "" {
		return value
	}
	return fallback
}
