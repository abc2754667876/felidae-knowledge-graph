package api

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
)

func registerRegions(mux *http.ServeMux, c Catalog) {
	for _, path := range []string{"/api/v1/regions", "/api/v1/regions/{id}", "/api/v1/regions/{id}/species", "/api/v1/species/{id}/regions"} {
		mux.HandleFunc(path, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Allow", "GET, HEAD")
			WriteError(w, 405, "method_not_allowed", "Method not allowed")
		})
	}
	mux.HandleFunc("GET /api/v1/regions", func(w http.ResponseWriter, r *http.Request) {
		f, err := regionFilter(r, false)
		if err != nil {
			WriteError(w, 400, "invalid_parameter", err.Error())
			return
		}
		respond(w, r, func(ctx context.Context) (any, error) { return c.ListRegions(ctx, f) })
	})
	mux.HandleFunc("GET /api/v1/regions/{id}", func(w http.ResponseWriter, r *http.Request) {
		if !detailParams(w, r) {
			return
		}
		respond(w, r, func(ctx context.Context) (any, error) { return c.Region(ctx, r.PathValue("id")) })
	})
	mux.HandleFunc("GET /api/v1/regions/{id}/species", func(w http.ResponseWriter, r *http.Request) {
		if !pathID(w, r) {
			return
		}
		if err := validateQuery(r, map[string]bool{"presence": true, "includeDomestic": true, "page": true, "pageSize": true}); err != nil {
			WriteError(w, 400, "invalid_parameter", err.Error())
			return
		}
		f, err := speciesFilter(r)
		if err != nil {
			WriteError(w, 400, "invalid_parameter", err.Error())
			return
		}
		respond(w, r, func(ctx context.Context) (any, error) { return c.RegionSpecies(ctx, r.PathValue("id"), f) })
	})
	mux.HandleFunc("GET /api/v1/species/{id}/regions", func(w http.ResponseWriter, r *http.Request) {
		if !pathID(w, r) {
			return
		}
		f, err := regionFilter(r, true)
		if err != nil {
			WriteError(w, 400, "invalid_parameter", err.Error())
			return
		}
		respond(w, r, func(ctx context.Context) (any, error) { return c.SpeciesRegions(ctx, r.PathValue("id"), f) })
	})
}
func pathID(w http.ResponseWriter, r *http.Request) bool {
	id := r.PathValue("id")
	if strings.TrimSpace(id) == "" || utf8.RuneCountInString(id) > 200 || strings.Contains(id, "/") {
		WriteError(w, 400, "invalid_parameter", "Invalid id")
		return false
	}
	return true
}
func regionFilter(r *http.Request, distribution bool) (model.RegionFilter, error) {
	allowed := map[string]bool{"kind": true, "q": true, "page": true, "pageSize": true}
	if distribution {
		allowed = map[string]bool{"page": true, "pageSize": true}
	}
	f := model.RegionFilter{Page: 1, PageSize: 20}
	if err := validateQuery(r, allowed); err != nil {
		return f, err
	}
	// Reuse the common pagination and search validation without changing r.
	copyRequest := r.Clone(r.Context())
	u := *r.URL
	q := r.URL.Query()
	f.Kind = q.Get("kind")
	if q.Has("kind") && f.Kind != "country" && f.Kind != "continent" {
		return f, errors.New("Invalid kind")
	}
	q.Del("kind")
	u.RawQuery = q.Encode()
	copyRequest.URL = &u
	common, err := speciesFilter(copyRequest)
	f.Q, f.Page, f.PageSize = common.Q, common.Page, common.PageSize
	return f, err
}
