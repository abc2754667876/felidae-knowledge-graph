package api

import (
	"context"
	"errors"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
	"net/http"
	"strings"
)

func sidebarFilter(r *http.Request, kind string) (model.SidebarFilter, error) {
	allowed := map[string]bool{"includeDomestic": true}
	if kind == "species" {
		for _, k := range []string{"page", "pageSize", "regionId", "presence", "include"} {
			allowed[k] = true
		}
	}
	if kind == "regions" {
		for _, k := range []string{"page", "pageSize", "kind", "presence"} {
			allowed[k] = true
		}
	}
	f := model.SidebarFilter{}
	if err := validateQuery(r, allowed); err != nil {
		return f, err
	}
	q := r.URL.Query()
	if q.Has("include") {
		seen := map[string]bool{}
		for _, v := range strings.Split(q.Get("include"), ",") {
			if seen[v] {
				return f, errors.New("Repeated include")
			}
			seen[v] = true
			switch v {
			case "reportedStatus":
				f.IncludeStatus = true
			case "regionsSummary":
				f.IncludeRegions = true
			default:
				return f, errors.New("Invalid include")
			}
		}
	}
	if q.Has("kind") {
		f.Kind = q.Get("kind")
		if f.Kind != "country" && f.Kind != "continent" {
			return f, errors.New("Invalid kind")
		}
	}
	q.Del("include")
	q.Del("kind")
	if !q.Has("includeDomestic") {
		q.Set("includeDomestic", "true")
	}
	if kind == "regions" && !q.Has("presence") {
		q.Set("presence", "all")
	}
	clone := r.Clone(r.Context())
	u := *r.URL
	u.RawQuery = q.Encode()
	clone.URL = &u
	common, err := speciesFilter(clone)
	f.SpeciesFilter = common
	return f, err
}
func registerSidebar(mux *http.ServeMux, c Catalog) {
	for _, kind := range []string{"stats", "species", "regions", "evidence"} {
		path := "/api/v1/taxa/{id}/" + kind
		mux.HandleFunc(path, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Allow", "GET, HEAD")
			WriteError(w, 405, "method_not_allowed", "Method not allowed")
		})
		mux.HandleFunc("GET "+path, func(w http.ResponseWriter, r *http.Request) {
			if !pathID(w, r) {
				return
			}
			id := r.PathValue("id")
			if kind == "evidence" {
				f, err := evidenceFilter(r, true)
				if err != nil {
					WriteError(w, 400, "invalid_parameter", err.Error())
					return
				}
				respond(w, r, func(ctx context.Context) (any, error) { return c.TaxonEvidence(ctx, id, f) })
				return
			}
			f, err := sidebarFilter(r, kind)
			if err != nil {
				WriteError(w, 400, "invalid_parameter", err.Error())
				return
			}
			respond(w, r, func(ctx context.Context) (any, error) {
				switch kind {
				case "stats":
					return c.TaxonStats(ctx, id, f)
				case "species":
					return c.TaxonSpecies(ctx, id, f)
				default:
					return c.TaxonRegions(ctx, id, f)
				}
			})
		})
	}
}
