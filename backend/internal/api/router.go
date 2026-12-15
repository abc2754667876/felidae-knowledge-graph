package api

import (
	"context"
	"log"
	"net/http"
	"time"
)

func NewRouter(checkReady func(context.Context) error, readyTimeout time.Duration, catalogs ...Catalog) http.Handler {
	var catalog Catalog
	if len(catalogs) > 0 {
		catalog = catalogs[0]
	}
	return NewRouterWithAgent(checkReady, readyTimeout, catalog, nil)
}

func NewRouterWithAgent(checkReady func(context.Context) error, readyTimeout time.Duration, catalog Catalog, agentSvc AgentService) http.Handler {
	mux := http.NewServeMux()
	registerAudio(mux)
	registerImages(mux)
	registerEarthImages(mux)
	registerAgent(mux, agentSvc)
	if catalog != nil {
		registerCatalog(mux, catalog)
	}
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, _ *http.Request) {
		WriteJSON(w, http.StatusOK, map[string]string{
			"status":  "ok",
			"service": "felidae-knowledge-graph",
		})
	})
	mux.HandleFunc("GET /api/ready", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), readyTimeout)
		defer cancel()
		if err := checkReady(ctx); err != nil {
			log.Printf("neo4j readiness check failed: %v", err)
			WriteError(w, http.StatusServiceUnavailable, "database_unavailable", "Database unavailable")
			return
		}
		WriteJSON(w, http.StatusOK, map[string]string{"status": "ready"})
	})
	mux.HandleFunc("/api/", func(w http.ResponseWriter, _ *http.Request) {
		WriteError(w, http.StatusNotFound, "not_found", "Endpoint not found")
	})
	return mux
}
