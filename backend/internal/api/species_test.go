package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/service"
)

type catalogStub struct {
	calls  int
	filter model.SpeciesFilter
	err    error
}

func (s *catalogStub) ListSpecies(ctx context.Context, f model.SpeciesFilter) (model.SpeciesList, error) {
	s.calls++
	s.filter = f
	return model.SpeciesList{Items: []model.Species{}, Page: model.Page{Number: f.Page, Size: f.PageSize}}, s.err
}
func (s *catalogStub) Species(context.Context, string) (model.SpeciesDetail, error) {
	s.calls++
	return model.SpeciesDetail{}, s.err
}
func (s *catalogStub) Taxonomy(context.Context) (model.Taxonomy, error) {
	s.calls++
	return model.Taxonomy{}, s.err
}
func (s *catalogStub) Taxon(context.Context, string) (model.TaxonDetail, error) {
	s.calls++
	return model.TaxonDetail{}, s.err
}
func TestSpeciesParameters(t *testing.T) {
	for _, query := range []string{"page=0", "page=-1", "page=1.2", "page=2147483648", "pageSize=101", "pageSize=0", "pageSize=", "includeDomestic=1", "includeDomestic=TRUE", "presence=maybe", "reportedStatus=unknown", "reportedStatus=EX%7CEW", "reportedStatus=", "sort=n.name%20DESC", "page=1&page=2", "unknown=x", "q=%zz", "genusId=%20", "regionId=", "q=" + strings.Repeat("a", 201)} {
		t.Run(query, func(t *testing.T) {
			s := &catalogStub{}
			router := NewRouter(nil, time.Second, s)
			w := httptest.NewRecorder()
			router.ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/species?"+query, nil))
			if w.Code != 400 || s.calls != 0 {
				t.Fatalf("status %d calls %d body %s", w.Code, s.calls, w.Body)
			}
		})
	}
	s := &catalogStub{}
	router := NewRouter(nil, time.Second, s)
	for _, path := range []string{"/api/v1/species", "/api/v1/species?q=%20cat%20&genusId=g&subfamilyId=s&regionId=r&presence=all&reportedStatus=NT&includeDomestic=true&page=2&pageSize=5&sort=nameEn"} {
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 200 {
			t.Fatal(w.Body)
		}
	}
	if f := s.filter; f.Q != "cat" || f.Page != 2 || f.PageSize != 5 || f.Presence != "all" || !f.IncludeDomestic || f.Sort != "nameEn" || f.GenusID != "g" || f.SubfamilyID != "s" || f.RegionID != "r" || f.ReportedStatus != "NT" {
		t.Fatalf("wrong filter %+v", f)
	}
}
func TestCatalogRoutesAndErrors(t *testing.T) {
	for _, path := range []string{"/api/v1/species/mdd%3A1005979", "/api/v1/taxonomy", "/api/v1/taxa/mdd%3A2.5%3Afamily%3AFelidae"} {
		for _, tc := range []struct {
			err    error
			status int
			code   string
		}{{nil, 200, ""}, {service.ErrNotFound, 404, "not_found"}, {service.ErrDatabaseUnavailable, 503, "database_unavailable"}, {context.DeadlineExceeded, 503, "database_unavailable"}, {errors.New("secret cypher"), 500, "internal_error"}} {
			s := &catalogStub{err: tc.err}
			router := NewRouter(nil, time.Second, s)
			w := httptest.NewRecorder()
			router.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
			if w.Code != tc.status {
				t.Fatalf("%s: %d %s", path, w.Code, w.Body)
			}
			var body map[string]json.RawMessage
			if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if tc.err == nil {
				if body["data"] == nil {
					t.Fatal("missing envelope")
				}
			} else {
				var e struct{ Code, Message string }
				if err := json.Unmarshal(body["error"], &e); err != nil {
					t.Fatal(err)
				}
				if e.Code != tc.code || e.Message == "secret cypher" {
					t.Fatalf("bad error %+v", e)
				}
			}
		}
		s := &catalogStub{}
		w := httptest.NewRecorder()
		NewRouter(nil, time.Second, s).ServeHTTP(w, httptest.NewRequest("GET", path+"?q=x", nil))
		if w.Code != 400 || s.calls != 0 {
			t.Fatal("unexpected detail query accepted")
		}
	}
}

func TestCatalogMethodNotAllowed(t *testing.T) {
	for _, path := range []string{"/api/v1/species", "/api/v1/species/mdd%3A1005979", "/api/v1/taxonomy", "/api/v1/taxa/mdd%3A2.5%3Afamily%3AFelidae"} {
		s := &catalogStub{}
		w := httptest.NewRecorder()
		NewRouter(nil, time.Second, s).ServeHTTP(w, httptest.NewRequest("POST", path, nil))
		if w.Code != 405 || w.Header().Get("Allow") != "GET, HEAD" || s.calls != 0 {
			t.Fatalf("%s: status=%d body=%s", path, w.Code, w.Body)
		}
	}
}

func (s *catalogStub) ListRegions(context.Context, model.RegionFilter) (model.RegionList, error) {
	s.calls++
	return model.RegionList{}, s.err
}
func (s *catalogStub) Region(context.Context, string) (model.Region, error) {
	s.calls++
	return model.Region{}, s.err
}
func (s *catalogStub) RegionSpecies(_ context.Context, _ string, f model.SpeciesFilter) (model.SpeciesList, error) {
	s.calls++
	s.filter = f
	return model.SpeciesList{}, s.err
}
func (s *catalogStub) SpeciesRegions(context.Context, string, model.RegionFilter) (model.DistributionList, error) {
	s.calls++
	return model.DistributionList{}, s.err
}

func (s *catalogStub) SpeciesEvidence(context.Context, string, model.EvidenceFilter) (model.EvidenceList, error) {
	s.calls++
	return model.EvidenceList{}, s.err
}

func (s *catalogStub) ListSources(context.Context, model.EvidenceFilter) (model.SourceList, error) {
	s.calls++
	return model.SourceList{}, s.err
}

func (s *catalogStub) ListReleases(context.Context, model.EvidenceFilter) (model.ReleaseList, error) {
	s.calls++
	return model.ReleaseList{}, s.err
}

func (s *catalogStub) ReportedStatus(context.Context, string) (model.SpeciesReportedStatus, error) {
	s.calls++
	return model.SpeciesReportedStatus{}, s.err
}

func (s *catalogStub) SpeciesGraph(context.Context, string, model.GraphInclude) (model.SpeciesGraph, error) {
	s.calls++
	return model.SpeciesGraph{}, s.err
}
func (s *catalogStub) Stats(context.Context) (model.Statistics, error) {
	s.calls++
	return model.Statistics{}, s.err
}

func (s *catalogStub) TaxonStats(context.Context, string, model.SidebarFilter) (model.TaxonStatistics, error) {
	s.calls++
	return model.TaxonStatistics{}, s.err
}
func (s *catalogStub) TaxonSpecies(context.Context, string, model.SidebarFilter) (model.TaxonMemberList, error) {
	s.calls++
	return model.TaxonMemberList{}, s.err
}
func (s *catalogStub) TaxonRegions(context.Context, string, model.SidebarFilter) (model.TaxonRegionList, error) {
	s.calls++
	return model.TaxonRegionList{}, s.err
}
func (s *catalogStub) TaxonEvidence(context.Context, string, model.EvidenceFilter) (model.EvidenceList, error) {
	s.calls++
	return model.EvidenceList{}, s.err
}
