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

func TestGraphParameters(t *testing.T) {
	for _, query := range []string{"include=", "include=taxonomy,", "include=taxonomy,taxonomy", "include=regions&include=taxonomy", "include=assessments", "include=taxonomy,occurrences", "include=Taxonomy", "include=taxonomy,%20regions", "page=1", "include=%zz"} {
		s := &catalogStub{}
		w := httptest.NewRecorder()
		NewRouter(nil, time.Second, s).ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/species/x/graph?"+query, nil))
		if w.Code != 400 || s.calls != 0 {
			t.Fatalf("%s: %d %s", query, w.Code, w.Body)
		}
	}
	for _, query := range []string{"", "?include=taxonomy", "?include=regions", "?include=regions,taxonomy"} {
		r := httptest.NewRequest("GET", "/api/v1/species/x/graph"+query, nil)
		f, err := graphInclude(r)
		if err != nil || f.Taxonomy != (query != "?include=regions") || f.Regions != (query != "?include=taxonomy") {
			t.Fatalf("%s %+v %v", query, f, err)
		}
	}
	for _, id := range []string{"%20", "a%2Fb", strings.Repeat("a", 201)} {
		w := httptest.NewRecorder()
		NewRouter(nil, time.Second, &catalogStub{}).ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/species/"+id+"/graph", nil))
		if w.Code != 400 {
			t.Fatal(w.Code)
		}
	}
}
func TestGraphStatsRoutes(t *testing.T) {
	for _, path := range []string{"/api/v1/species/x/graph", "/api/v1/stats"} {
		for _, tc := range []struct {
			err    error
			status int
		}{{nil, 200}, {service.ErrNotFound, 404}, {service.ErrDatabaseUnavailable, 503}, {context.DeadlineExceeded, 503}, {errors.New("secret"), 500}} {
			s := &catalogStub{err: tc.err}
			w := httptest.NewRecorder()
			NewRouter(nil, time.Second, s).ServeHTTP(w, httptest.NewRequest("GET", path, nil))
			if w.Code != tc.status || s.calls != 1 || strings.Contains(w.Body.String(), "secret") {
				t.Fatal(w.Code, w.Body)
			}
		}
		s := &catalogStub{}
		w := httptest.NewRecorder()
		NewRouter(nil, time.Second, s).ServeHTTP(w, httptest.NewRequest("POST", path, nil))
		if w.Code != 405 || w.Header().Get("Allow") != "GET, HEAD" || s.calls != 0 {
			t.Fatal(w.Code)
		}
		w = httptest.NewRecorder()
		NewRouter(nil, time.Second, s).ServeHTTP(w, httptest.NewRequest("GET", path+"?unknown=x", nil))
		if w.Code != 400 {
			t.Fatal(w.Code)
		}
	}
}
