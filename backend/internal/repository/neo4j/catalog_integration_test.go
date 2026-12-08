package neo4jrepo

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/config"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/service"
)

// Opt-in read-only test against the formally imported MDD-2.5 database.
// No fixtures are written and no deployed service is changed.
func TestCatalogIntegration(t *testing.T) {
	if os.Getenv("NEO4J_INTEGRATION") != "1" {
		t.Skip("set NEO4J_INTEGRATION=1 and standard NEO4J_* connection settings")
	}
	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()
	client, err := Connect(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close(ctx)
	s := service.NewCatalog(client)
	list := func(f model.SpeciesFilter) model.SpeciesList {
		t.Helper()
		queryCtx, queryCancel := context.WithTimeout(ctx, 5*time.Second)
		defer queryCancel()
		r, err := s.ListSpecies(queryCtx, f)
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	base := model.SpeciesFilter{Page: 1, PageSize: 100, Sort: "scientificName", Presence: "reported"}
	wild := list(base)
	allFilter := base
	allFilter.IncludeDomestic = true
	all := list(allFilter)
	if wild.Page.Total < 1 || all.Page.Total <= wild.Page.Total || int64(len(all.Items)) != all.Page.Total {
		t.Fatalf("wild/all counts: %d/%d", wild.Page.Total, all.Page.Total)
	}
	for _, item := range wild.Items {
		if item.IsDomestic == nil || *item.IsDomestic {
			t.Fatal("domestic or unknown in wild list")
		}
	}
	f := base
	f.Page = 1000
	empty := list(f)
	if len(empty.Items) != 0 || empty.Page.Total != wild.Page.Total {
		t.Fatal("empty page lost total")
	}
	for _, q := range []string{"猎豹", "CHEETAH", "Acinonyx jubatus"} {
		f := base
		f.Q = q
		r := list(f)
		if r.Page.Total != 1 || r.Items[0].ID != "mdd:1005979" {
			t.Fatalf("search %q: %+v", q, r)
		}
	}
	for _, f := range []model.SpeciesFilter{
		{GenusID: "mdd:2.5:genus:Acinonyx"}, {SubfamilyID: "mdd:2.5:subfamily:Felinae"}, {RegionID: "continent:Africa"}, {RegionID: "iso3166:TG", Presence: "uncertain"}, {ReportedStatus: "VU"}, {ReportedStatus: "NT"}, {Q: "Caracal Lynx"},
	} {
		f.Page = 1
		f.PageSize = 100
		f.Sort = "nameEn"
		if f.Presence == "" {
			f.Presence = "reported"
		}
		t.Logf("testing filter %+v", f)
		if r := list(f); r.Page.Total == 0 {
			t.Fatalf("filter has no result: %+v", f)
		}
	}
	f = base
	f.GenusID = "missing"
	if list(f).Page.Total != 0 {
		t.Fatal("unknown genus should be empty")
	}
	detail, err := s.Species(ctx, "mdd:1005979")
	if err != nil {
		t.Fatal(err)
	}
	if detail.DisplayName != "猎豹" || detail.AuthorityYear == nil || *detail.AuthorityYear != "1775" || len(detail.TaxonomyPath) != 3 {
		t.Fatalf("bad detail %+v", detail)
	}
	taxon, err := s.Taxon(ctx, "mdd:2.5:genus:Acinonyx")
	if err != nil || taxon.Parent == nil || len(taxon.Children) != 1 {
		t.Fatalf("bad genus %+v %v", taxon, err)
	}
	tree, err := s.Taxonomy(ctx)
	if err != nil {
		t.Fatal(err)
	}
	count := 0
	var walk func(*model.TaxonomyNode)
	walk = func(n *model.TaxonomyNode) {
		if n.Rank == "species" {
			count++
		}
		for _, c := range n.Children {
			walk(c)
		}
	}
	for _, n := range tree.Items {
		walk(n)
	}
	if int64(count) != all.Page.Total {
		t.Fatalf("tree species %d != list %d", count, all.Page.Total)
	}
	regions, err := s.ListRegions(ctx, model.RegionFilter{Page: 1, PageSize: 100})
	if err != nil || regions.Page.Total < 100 || len(regions.Items) != 100 {
		t.Fatalf("regions %+v %v", regions.Page, err)
	}
	countries, err := s.ListRegions(ctx, model.RegionFilter{Kind: "country", Page: 1, PageSize: 1})
	if err != nil || countries.Page.Total == 0 || countries.Items[0].Kind != "country" {
		t.Fatalf("countries %+v %v", countries, err)
	}
	continents, err := s.ListRegions(ctx, model.RegionFilter{Kind: "continent", Page: 1, PageSize: 100})
	if err != nil || continents.Page.Total == 0 || countries.Page.Total+continents.Page.Total != regions.Page.Total {
		t.Fatalf("continents %+v %v", continents, err)
	}
	china, err := s.Region(ctx, "iso3166:CN")
	if err != nil || china.DisplayName != "中国" || china.ISO2 == nil || *china.ISO2 != "CN" {
		t.Fatalf("china %+v %v", china, err)
	}
	for _, q := range []string{"中国", "CHINA", "cn"} {
		r, err := s.ListRegions(ctx, model.RegionFilter{Q: q, Page: 1, PageSize: 100})
		if err != nil || r.Page.Total == 0 {
			t.Fatalf("region search %q: %+v %v", q, r, err)
		}
	}
	regionSpecies, err := s.RegionSpecies(ctx, "iso3166:TG", model.SpeciesFilter{Presence: "uncertain", Page: 1, PageSize: 100, Sort: "scientificName"})
	if err != nil || regionSpecies.Page.Total == 0 {
		t.Fatalf("uncertain species %+v %v", regionSpecies, err)
	}
	for _, sp := range regionSpecies.Items {
		distributions, err := s.SpeciesRegions(ctx, sp.ID, model.RegionFilter{Page: 1, PageSize: 100})
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, d := range distributions.Items {
			if len(d.Evidence) == 0 {
				t.Fatal("missing public evidence")
			}
			for _, e := range d.Evidence {
				if e.StatementID == "" || e.SourceRecordID == "" || e.ReleaseID == "" || e.SourceID == "" {
					t.Fatalf("incomplete evidence %+v", e)
				}
			}
			if d.ID == "iso3166:TG" && d.PresenceQualifier == "uncertain" {
				found = true
			}
		}
		if !found {
			t.Fatal("reverse distribution missing uncertain Togo")
		}
		empty, err := s.SpeciesRegions(ctx, sp.ID, model.RegionFilter{Page: 1000, PageSize: 1})
		if err != nil || len(empty.Items) != 0 || empty.Page.Total != distributions.Page.Total {
			t.Fatalf("empty page %+v %v", empty, err)
		}
	}
	if _, err := s.Region(ctx, "missing"); !errors.Is(err, service.ErrNotFound) {
		t.Fatalf("region not found: %v", err)
	}
	if _, err := s.RegionSpecies(ctx, "missing", base); !errors.Is(err, service.ErrNotFound) {
		t.Fatalf("region species not found: %v", err)
	}
	for _, id := range []string{"missing", "mdd:2.5:genus:Acinonyx"} {
		if _, err := s.SpeciesRegions(ctx, id, model.RegionFilter{Page: 1, PageSize: 20}); !errors.Is(err, service.ErrNotFound) {
			t.Fatalf("species regions not found: %v", err)
		}
	}
	t.Logf("verified regions=%d countries=%d continents=%d uncertain Togo species=%d", regions.Page.Total, countries.Page.Total, continents.Page.Total, regionSpecies.Page.Total)

	t.Logf("verified wild=%d all=%d taxonomy species=%d", wild.Page.Total, all.Page.Total, count)
}
