package api

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
)

func graphInclude(r *http.Request) (model.GraphInclude, error) {
	result := model.GraphInclude{Taxonomy: true, Regions: true}
	if err := validateQuery(r, map[string]bool{"include": true}); err != nil {
		return result, err
	}
	if !r.URL.Query().Has("include") {
		return result, nil
	}
	result = model.GraphInclude{}
	seen := map[string]bool{}
	for _, part := range strings.Split(r.URL.Query().Get("include"), ",") {
		if seen[part] {
			return result, errors.New("Invalid include")
		}
		seen[part] = true
		switch part {
		case "taxonomy":
			result.Taxonomy = true
		case "regions":
			result.Regions = true
		default:
			return result, errors.New("Invalid include")
		}
	}
	return result, nil
}
func registerGraph(mux *http.ServeMux, c Catalog) {
	for _, path := range []string{"/api/v1/species/{id}/graph", "/api/v1/stats"} {
		mux.HandleFunc(path, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Allow", "GET, HEAD")
			WriteError(w, 405, "method_not_allowed", "Method not allowed")
		})
	}
	mux.HandleFunc("GET /api/v1/species/{id}/graph", func(w http.ResponseWriter, r *http.Request) {
		if !pathID(w, r) {
			return
		}
		include, err := graphInclude(r)
		if err != nil {
			WriteError(w, 400, "invalid_parameter", err.Error())
			return
		}
		respond(w, r, func(ctx context.Context) (any, error) { return c.SpeciesGraph(ctx, r.PathValue("id"), include) })
	})
	mux.HandleFunc("GET /api/v1/stats", func(w http.ResponseWriter, r *http.Request) {
		if err := validateQuery(r, nil); err != nil {
			WriteError(w, 400, "invalid_parameter", err.Error())
			return
		}
		respond(w, r, func(ctx context.Context) (any, error) { return c.Stats(ctx) })
	})
}
