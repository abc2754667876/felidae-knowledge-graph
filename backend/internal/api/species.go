package api

import (
	"context"
	"errors"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/service"
)

const queryTimeout = 5 * time.Second

type Catalog interface {
	TaxonStats(context.Context, string, model.SidebarFilter) (model.TaxonStatistics, error)
	TaxonSpecies(context.Context, string, model.SidebarFilter) (model.TaxonMemberList, error)
	TaxonRegions(context.Context, string, model.SidebarFilter) (model.TaxonRegionList, error)
	TaxonEvidence(context.Context, string, model.EvidenceFilter) (model.EvidenceList, error)
	SpeciesGraph(context.Context, string, model.GraphInclude) (model.SpeciesGraph, error)
	Stats(context.Context) (model.Statistics, error)
	SpeciesEvidence(context.Context, string, model.EvidenceFilter) (model.EvidenceList, error)
	ReportedStatus(context.Context, string) (model.SpeciesReportedStatus, error)
	ListSources(context.Context, model.EvidenceFilter) (model.SourceList, error)
	ListReleases(context.Context, model.EvidenceFilter) (model.ReleaseList, error)
	ListSpecies(context.Context, model.SpeciesFilter) (model.SpeciesList, error)
	Species(context.Context, string) (model.SpeciesDetail, error)
	Taxonomy(context.Context) (model.Taxonomy, error)
	Taxon(context.Context, string) (model.TaxonDetail, error)
	ListRegions(context.Context, model.RegionFilter) (model.RegionList, error)
	Region(context.Context, string) (model.Region, error)
	RegionSpecies(context.Context, string, model.SpeciesFilter) (model.SpeciesList, error)
	SpeciesRegions(context.Context, string, model.RegionFilter) (model.DistributionList, error)
}

func registerCatalog(mux *http.ServeMux, c Catalog) {
	registerSidebar(mux, c)
	registerGraph(mux, c)
	registerRegions(mux, c)
	registerEvidence(mux, c)
	for _, path := range []string{"/api/v1/species", "/api/v1/species/{id}", "/api/v1/taxonomy", "/api/v1/taxa/{id}"} {
		mux.HandleFunc(path, func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Allow", "GET, HEAD")
			WriteError(w, http.StatusMethodNotAllowed, "method_not_allowed", "Method not allowed")
		})
	}

	mux.HandleFunc("GET /api/v1/species", func(w http.ResponseWriter, r *http.Request) {
		f, err := speciesFilter(r)
		if err != nil {
			WriteError(w, 400, "invalid_parameter", err.Error())
			return
		}
		respond(w, r, func(ctx context.Context) (any, error) { return c.ListSpecies(ctx, f) })
	})
	mux.HandleFunc("GET /api/v1/species/{id}", func(w http.ResponseWriter, r *http.Request) {
		if !detailParams(w, r) {
			return
		}
		respond(w, r, func(ctx context.Context) (any, error) { return c.Species(ctx, r.PathValue("id")) })
	})
	mux.HandleFunc("GET /api/v1/taxonomy", func(w http.ResponseWriter, r *http.Request) {
		if err := validateQuery(r, nil); err != nil {
			WriteError(w, 400, "invalid_parameter", err.Error())
			return
		}
		respond(w, r, func(ctx context.Context) (any, error) { return c.Taxonomy(ctx) })
	})
	mux.HandleFunc("GET /api/v1/taxa/{id}", func(w http.ResponseWriter, r *http.Request) {
		if !detailParams(w, r) {
			return
		}
		respond(w, r, func(ctx context.Context) (any, error) { return c.Taxon(ctx, r.PathValue("id")) })
	})
}
func respond(w http.ResponseWriter, r *http.Request, call func(context.Context) (any, error)) {
	ctx, cancel := context.WithTimeout(r.Context(), queryTimeout)
	defer cancel()
	data, err := call(ctx)
	switch {
	case err == nil:
		WriteData(w, 200, data)
	case errors.Is(err, service.ErrNotFound):
		WriteError(w, 404, "not_found", "Resource not found")
	case errors.Is(err, service.ErrDatabaseUnavailable), errors.Is(err, context.DeadlineExceeded), errors.Is(err, context.Canceled):
		log.Printf("catalog query failed: %v", err)
		WriteError(w, 503, "database_unavailable", "Database unavailable")
	default:
		log.Printf("catalog query failed: %v", err)
		WriteError(w, 500, "internal_error", "Internal server error")
	}
}
func validateQuery(r *http.Request, allowed map[string]bool) error {
	q, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		return errors.New("Invalid query string")
	}
	for k, v := range q {
		if !allowed[k] || len(v) != 1 {
			return errors.New("Unknown or repeated query parameter")
		}
	}
	return nil
}
func detailParams(w http.ResponseWriter, r *http.Request) bool {
	err := validateQuery(r, nil)
	id := r.PathValue("id")
	if err == nil && (strings.TrimSpace(id) == "" || utf8.RuneCountInString(id) > 200 || strings.Contains(id, "/")) {
		err = errors.New("Invalid id")
	}
	if err != nil {
		WriteError(w, 400, "invalid_parameter", err.Error())
		return false
	}
	return true
}
func speciesFilter(r *http.Request) (model.SpeciesFilter, error) {
	f := model.SpeciesFilter{Page: 1, PageSize: 20, Presence: "reported", Sort: "scientificName"}
	allowed := map[string]bool{}
	for _, k := range []string{"q", "genusId", "subfamilyId", "regionId", "presence", "reportedStatus", "includeDomestic", "page", "pageSize", "sort"} {
		allowed[k] = true
	}
	if err := validateQuery(r, allowed); err != nil {
		return f, err
	}
	q := r.URL.Query()
	for k, v := range q {
		if v[0] == "" && k != "q" {
			return f, errors.New("Invalid " + k)
		}
	}
	f.Q = strings.TrimSpace(q.Get("q"))
	f.GenusID = q.Get("genusId")
	f.SubfamilyID = q.Get("subfamilyId")
	f.RegionID = q.Get("regionId")
	f.ReportedStatus = q.Get("reportedStatus")
	for _, v := range []string{f.Q, f.GenusID, f.SubfamilyID, f.RegionID} {
		if utf8.RuneCountInString(v) > 200 {
			return f, errors.New("Search or ID too long")
		}
	}
	for _, k := range []string{"genusId", "subfamilyId", "regionId"} {
		if v, ok := q[k]; ok && strings.TrimSpace(v[0]) == "" {
			return f, errors.New("Invalid " + k)
		}
	}
	if q.Has("presence") {
		f.Presence = q.Get("presence")
	}
	if f.Presence != "reported" && f.Presence != "uncertain" && f.Presence != "all" {
		return f, errors.New("Invalid presence")
	}
	if q.Has("sort") {
		f.Sort = q.Get("sort")
	}
	if f.Sort != "scientificName" && f.Sort != "nameEn" {
		return f, errors.New("Invalid sort")
	}
	if q.Has("includeDomestic") {
		switch q.Get("includeDomestic") {
		case "true":
			f.IncludeDomestic = true
		case "false":
		default:
			return f, errors.New("Invalid includeDomestic")
		}
	}
	if q.Has("reportedStatus") {
		switch f.ReportedStatus {
		case "EX", "EW", "CR", "EN", "VU", "NT", "LC", "DD", "NE":
		default:
			return f, errors.New("Invalid reportedStatus")
		}
	}

	for _, item := range []struct {
		k      string
		target *int
		max    int
	}{{"page", &f.Page, 2147483647}, {"pageSize", &f.PageSize, 100}} {
		if !q.Has(item.k) {
			continue
		}
		v := q.Get(item.k)
		for _, c := range v {
			if c < '0' || c > '9' {
				return f, errors.New("Invalid " + item.k)
			}
		}
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > item.max {
			return f, errors.New("Invalid " + item.k)
		}
		*item.target = n
	}
	return f, nil
}
