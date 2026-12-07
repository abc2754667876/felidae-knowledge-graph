package config

import (
	"strings"
	"testing"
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
}
