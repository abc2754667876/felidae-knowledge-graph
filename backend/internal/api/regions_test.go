package api

import (
	"context"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/service"
)

func TestRegionParameters(t *testing.T) {
	for _, tc := range []struct {
		path    string
		queries []string
	}{
		{"/api/v1/regions", []string{"kind=planet", "kind=", "kind=country&kind=continent", "q=" + strings.Repeat("猫", 201), "pageSize=101", "page=0", "q=%zz", "unknown=x", "page=1&page=2", "q=x;y"}},
		{"/api/v1/regions/iso3166%3ACN", []string{"q=x", "page=1"}},
		{"/api/v1/regions/iso3166%3ACN/species", []string{"presence=", "presence=maybe", "includeDomestic=1", "sort=nameEn", "q=cat", "regionId=x", "page=0", "pageSize=101", "page=1&page=2"}},
		{"/api/v1/species/mdd%3A1005979/regions", []string{"kind=country", "presence=reported", "includeDomestic=true", "pageSize=0", "page=2147483648", "unknown=x"}},
	} {
		for _, q := range tc.queries {
			s := &catalogStub{}
			w := httptest.NewRecorder()
			NewRouter(nil, time.Second, s).ServeHTTP(w, httptest.NewRequest("GET", tc.path+"?"+q, nil))
			if w.Code != 400 || s.calls != 0 {
				t.Fatalf("%s?%s: %d calls=%d %s", tc.path, q, w.Code, s.calls, w.Body)
			}
		}
	}
	r := httptest.NewRequest("GET", "/api/v1/regions?kind=country&q=%20中国%20&page=2&pageSize=10", nil)
	f, err := regionFilter(r, false)
	if err != nil || f.Kind != "country" || f.Q != "中国" || f.Page != 2 || f.PageSize != 10 {
		t.Fatalf("filter %+v %v", f, err)
	}
	s := &catalogStub{}
	w := httptest.NewRecorder()
	NewRouter(nil, time.Second, s).ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/regions/iso3166%3ACN/species?presence=all&includeDomestic=true&page=2&pageSize=3", nil))
	if w.Code != 200 || s.filter.Presence != "all" || !s.filter.IncludeDomestic || s.filter.Page != 2 || s.filter.PageSize != 3 {
		t.Fatalf("filter %+v status %d", s.filter, w.Code)
	}
}
func TestRegionRoutesAndErrors(t *testing.T) {
	for _, path := range []string{"/api/v1/regions", "/api/v1/regions/iso3166%3ACN", "/api/v1/regions/iso3166%3ACN/species", "/api/v1/species/mdd%3A1005979/regions"} {
		for _, tc := range []struct {
			err    error
			status int
			code   string
		}{{nil, 200, "data"}, {service.ErrNotFound, 404, "not_found"}, {service.ErrDatabaseUnavailable, 503, "database_unavailable"}, {context.DeadlineExceeded, 503, "database_unavailable"}, {errors.New("private Cypher"), 500, "internal_error"}} {
			s := &catalogStub{err: tc.err}
			w := httptest.NewRecorder()
			NewRouter(nil, time.Second, s).ServeHTTP(w, httptest.NewRequest("GET", path, nil))
			if w.Code != tc.status || !strings.Contains(w.Body.String(), `"`+tc.code+`"`) || strings.Contains(w.Body.String(), "private Cypher") {
				t.Fatalf("%s: %d %s", path, w.Code, w.Body)
			}
		}
		w := httptest.NewRecorder()
		s := &catalogStub{}
		NewRouter(nil, time.Second, s).ServeHTTP(w, httptest.NewRequest("POST", path, nil))
		if w.Code != 405 || w.Header().Get("Allow") != "GET, HEAD" || s.calls != 0 {
			t.Fatalf("method %s: %d", path, w.Code)
		}
	}
	for _, path := range []string{"/api/v1/regions/a%2Fb/species", "/api/v1/species/" + strings.Repeat("a", 201) + "/regions"} {
		w := httptest.NewRecorder()
		s := &catalogStub{}
		NewRouter(nil, time.Second, s).ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 400 || s.calls != 0 {
			t.Fatalf("invalid ID: %d", w.Code)
		}
	}
}
