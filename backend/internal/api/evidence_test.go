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

func TestEvidenceParameters(t *testing.T) {
	for _, tc := range []struct {
		path    string
		queries []string
	}{
		{"/api/v1/species/mdd%3A1005979/reported-status", []string{"page=1", "predicate=nameEn"}},
		{"/api/v1/species/mdd%3A1005979/evidence", []string{"predicate=", "predicate=HAS_ASSESSMENT", "predicate=OCCUPIES", "predicate=recordedAt", "predicate=nameEn&predicate=alias", "page=0", "pageSize=101", "page=2147483648", "pageSize=", "q=x", "predicate=%zz"}},
		{"/api/v1/sources", []string{"q=x", "page=1&page=2", "predicate=nameEn", "pageSize=-1", "pageSize=0"}},
		{"/api/v1/releases", []string{"rightsStatus=restricted", "page=", "page=1.5", "pageSize=101", "page=1;foo"}},
	} {
		for _, q := range tc.queries {
			s := &catalogStub{}
			w := httptest.NewRecorder()
			NewRouter(nil, time.Second, s).ServeHTTP(w, httptest.NewRequest("GET", tc.path+"?"+q, nil))
			if w.Code != 400 || s.calls != 0 {
				t.Fatalf("%s?%s: %d calls=%d", tc.path, q, w.Code, s.calls)
			}
		}
	}
	for _, q := range []string{"", "predicate=REPORTED_IN&page=2&pageSize=3", "predicate=reportedConservationStatus"} {
		r := httptest.NewRequest("GET", "/api/v1/species/x/evidence?"+q, nil)
		f, err := evidenceFilter(r, true)
		if err != nil {
			t.Fatal(err)
		}
		if q == "" && (f.Page != 1 || f.PageSize != 20) {
			t.Fatal(f)
		}
		if strings.Contains(q, "page=2") && (f.Page != 2 || f.PageSize != 3 || f.Predicate != "REPORTED_IN") {
			t.Fatal(f)
		}
	}
}
func TestEvidenceRoutesAndErrors(t *testing.T) {
	for _, path := range []string{"/api/v1/species/x/reported-status", "/api/v1/species/x/evidence", "/api/v1/sources", "/api/v1/releases"} {
		for _, tc := range []struct {
			err    error
			status int
			code   string
		}{{nil, 200, "data"}, {service.ErrNotFound, 404, "not_found"}, {service.ErrDatabaseUnavailable, 503, "database_unavailable"}, {context.DeadlineExceeded, 503, "database_unavailable"}, {errors.New("private Cypher"), 500, "internal_error"}} {
			s := &catalogStub{err: tc.err}
			w := httptest.NewRecorder()
			NewRouter(nil, time.Second, s).ServeHTTP(w, httptest.NewRequest("GET", path, nil))
			if w.Code != tc.status || !strings.Contains(w.Body.String(), `"`+tc.code+`"`) || strings.Contains(w.Body.String(), "private Cypher") || s.calls != 1 {
				t.Fatalf("%s: %d %s", path, w.Code, w.Body)
			}
		}
		w := httptest.NewRecorder()
		s := &catalogStub{}
		NewRouter(nil, time.Second, s).ServeHTTP(w, httptest.NewRequest("POST", path, nil))
		if w.Code != 405 || w.Header().Get("Allow") != "GET, HEAD" || s.calls != 0 {
			t.Fatal(path, w.Code)
		}
	}
	for _, path := range []string{"/api/v1/species/a%2Fb/evidence", "/api/v1/species/%20/reported-status", "/api/v1/species/" + strings.Repeat("猫", 201) + "/evidence"} {
		w := httptest.NewRecorder()
		s := &catalogStub{}
		NewRouter(nil, time.Second, s).ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 400 || s.calls != 0 {
			t.Fatal(path, w.Code)
		}
	}
}
