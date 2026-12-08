package neo4jrepo

import (
	"context"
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
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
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
	t.Logf("verified wild=%d all=%d taxonomy species=%d", wild.Page.Total, all.Page.Total, count)
}
