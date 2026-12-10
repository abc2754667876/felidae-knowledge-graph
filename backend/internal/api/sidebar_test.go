package api

import (
	"context"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/service"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestSidebarValidation(t *testing.T) {
	for kind, queries := range map[string][]string{
		"stats":    {"page=1", "includeDomestic=", "includeDomestic=1", "includeDomestic=true&includeDomestic=false"},
		"species":  {"include=", "include=reportedStatus,reportedStatus", "include=regions", "include=reportedStatus,%20regionsSummary", "pageSize=101", "page=0", "regionId=%20", "presence=unknown", "genusId=x", "page=1&page=2", "x=1"},
		"regions":  {"kind=", "kind=city", "presence=", "presence=maybe", "pageSize=0", "include=x", "includeDomestic=TRUE", "page=-1"},
		"evidence": {"predicate=HAS_ASSESSMENT", "predicate=", "pageSize=101", "x=1"},
	} {
		for _, q := range queries {
			t.Run(kind+"/"+q, func(t *testing.T) {
				s := &catalogStub{}
				w := httptest.NewRecorder()
				NewRouter(nil, time.Second, s).ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/taxa/id/"+kind+"?"+q, nil))
				if w.Code != 400 || s.calls != 0 {
					t.Fatalf("status=%d calls=%d body=%s", w.Code, s.calls, w.Body)
				}
			})
		}
	}
	for _, kind := range []string{"stats", "species", "regions", "evidence"} {
		for _, id := range []string{"%20", "a%2Fb", strings.Repeat("a", 201)} {
			s := &catalogStub{}
			w := httptest.NewRecorder()
			NewRouter(nil, time.Second, s).ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/taxa/"+id+"/"+kind, nil))
			if w.Code != 400 || s.calls != 0 {
				t.Fatalf("invalid id accepted: %s %d", id, w.Code)
			}
		}
	}
}
func TestSidebarFilters(t *testing.T) {
	for _, kind := range []string{"stats", "species", "regions"} {
		f, err := sidebarFilter(httptest.NewRequest("GET", "/", nil), kind)
		if err != nil || !f.IncludeDomestic || f.Page != 1 || f.PageSize != 20 {
			t.Fatalf("defaults: %+v %v", f, err)
		}
		if kind == "regions" && f.Presence != "all" {
			t.Fatal("region default must include uncertain")
		}
	}
	r := httptest.NewRequest("GET", "/?include=reportedStatus,regionsSummary&includeDomestic=false&regionId=iso3166%3ACN&presence=uncertain&page=2&pageSize=3", nil)
	f, err := sidebarFilter(r, "species")
	if err != nil || !f.IncludeRegions || !f.IncludeStatus || f.IncludeDomestic || f.RegionID != "iso3166:CN" || f.Page != 2 || f.PageSize != 3 || f.Presence != "uncertain" {
		t.Fatalf("filter %+v %v", f, err)
	}
	if !strings.Contains(r.URL.RawQuery, "include=") {
		t.Fatal("mutated caller URL")
	}
}
func TestSidebarRoutesAndErrors(t *testing.T) {
	for _, kind := range []string{"stats", "species", "regions", "evidence"} {
		for _, tc := range []struct {
			err    error
			status int
		}{{nil, 200}, {service.ErrNotFound, 404}, {service.ErrDatabaseUnavailable, 503}, {context.DeadlineExceeded, 503}} {
			s := &catalogStub{err: tc.err}
			router := NewRouter(nil, time.Second, s)
			w := httptest.NewRecorder()
			router.ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/taxa/id/"+kind, nil))
			if w.Code != tc.status || s.calls != 1 {
				t.Fatalf("%s %d %s", kind, w.Code, w.Body)
			}
		}
		s := &catalogStub{}
		router := NewRouter(nil, time.Second, s)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest("POST", "/api/v1/taxa/id/"+kind, nil))
		if w.Code != 405 || w.Header().Get("Allow") != "GET, HEAD" || s.calls != 0 {
			t.Fatalf("method: %d", w.Code)
		}
	}
}
