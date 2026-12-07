package config

import (
	"fmt"
	"os"
	"strconv"
	"time"
)

type Config struct {
	Port           string
	ListenHost     string
	Neo4jURI       string
	Neo4jUsername  string
	Neo4jPassword  string
	Neo4jDatabase  string
	ConnectTimeout time.Duration
	ReadyTimeout   time.Duration
}

func Load() (Config, error) {
	cfg := Config{
		Port:           envOrDefault("PORT", "8080"),
		ListenHost:     os.Getenv("LISTEN_HOST"),
		Neo4jURI:       envOrDefault("NEO4J_URI", "bolt://localhost:7687"),
		Neo4jUsername:  envOrDefault("NEO4J_USERNAME", "neo4j"),
		Neo4jPassword:  os.Getenv("NEO4J_PASSWORD"),
		Neo4jDatabase:  envOrDefault("NEO4J_DATABASE", "neo4j"),
		ConnectTimeout: 10 * time.Second,
		ReadyTimeout:   3 * time.Second,
	}

	port, err := strconv.Atoi(cfg.Port)
	if err != nil || port < 1 || port > 65535 {
		return Config{}, fmt.Errorf("PORT must be an integer between 1 and 65535")
	}
	if cfg.Neo4jPassword == "" {
		return Config{}, fmt.Errorf("NEO4J_PASSWORD is required")
	}
	return cfg, nil
}

func envOrDefault(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
