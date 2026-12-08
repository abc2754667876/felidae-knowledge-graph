package api

import (
	"context"
	"errors"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
	"net/http"
	"slices"
)

func evidenceFilter(r *http.Request, evidence bool) (model.EvidenceFilter, error) {
	allowed := map[string]bool{"page": true, "pageSize": true}
	if evidence {
		allowed["predicate"] = true
	}
	f := model.EvidenceFilter{}
	if err := validateQuery(r, allowed); err != nil {
		return f, err
	}
	q := r.URL.Query()
	if q.Has("predicate") {
		f.Predicate = q.Get("predicate")
		if !slices.Contains(model.PublicPredicates, f.Predicate) {
			return f, errors.New("Invalid predicate")
		}
	}
	copyRequest := r.Clone(r.Context())
	u := *r.URL
	q.Del("predicate")
	u.RawQuery = q.Encode()
	copyRequest.URL = &u
	common, err := speciesFilter(copyRequest)
	f.Page, f.PageSize = common.Page, common.PageSize
	return f, err
}
func registerEvidence(mux *http.ServeMux, c Catalog) {
	for _, path := range []string{"/api/v1/species/{id}/reported-status", "/api/v1/species/{id}/evidence", "/api/v1/sources", "/api/v1/releases"} {
		mux.HandleFunc(path, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Allow", "GET, HEAD")
			WriteError(w, 405, "method_not_allowed", "Method not allowed")
		})
	}
	mux.HandleFunc("GET /api/v1/species/{id}/reported-status", func(w http.ResponseWriter, r *http.Request) {
		if !detailParams(w, r) {
			return
		}
		respond(w, r, func(ctx context.Context) (any, error) { return c.ReportedStatus(ctx, r.PathValue("id")) })
	})
	mux.HandleFunc("GET /api/v1/species/{id}/evidence", func(w http.ResponseWriter, r *http.Request) {
		if !pathID(w, r) {
			return
		}
		f, err := evidenceFilter(r, true)
		if err != nil {
			WriteError(w, 400, "invalid_parameter", err.Error())
			return
		}
		respond(w, r, func(ctx context.Context) (any, error) { return c.SpeciesEvidence(ctx, r.PathValue("id"), f) })
	})
	for _, kind := range []string{"sources", "releases"} {
		mux.HandleFunc("GET /api/v1/"+kind, func(w http.ResponseWriter, r *http.Request) {
			f, err := evidenceFilter(r, false)
			if err != nil {
				WriteError(w, 400, "invalid_parameter", err.Error())
				return
			}
			respond(w, r, func(ctx context.Context) (any, error) {
				if kind == "sources" {
					return c.ListSources(ctx, f)
				}
				return c.ListReleases(ctx, f)
			})
		})
	}
}
