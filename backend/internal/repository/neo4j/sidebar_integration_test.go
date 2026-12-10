package neo4jrepo

import (
	"context"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/config"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/service"
	"os"
	"testing"
	"time"
)

func TestSidebarIntegration(t *testing.T) {
	if os.Getenv("NEO4J_INTEGRATION") != "1" {
		t.Skip("requires imported MDD-2.5 database")
	}
	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	client, err := Connect(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close(ctx)
	s := service.NewCatalog(client)
	root := "mdd:2.5:family:Felidae"
	f := model.SidebarFilter{SpeciesFilter: model.SpeciesFilter{IncludeDomestic: true, Page: 1, PageSize: 100, Presence: "all", Sort: "scientificName"}, IncludeStatus: true, IncludeRegions: true}
	stats, err := s.TaxonStats(ctx, root, f)
	if err != nil {
		t.Fatal(err)
	}
	members, err := s.TaxonSpecies(ctx, root, f)
	if err != nil {
		t.Fatal(err)
	}
	if stats.Counts.Species != len(members.Items) || stats.Counts.Species == 0 {
		t.Fatalf("stats=%+v members=%+v", stats, members.Page)
	}
	sums := map[string]int{}
	for _, item := range members.Items {
		if item.Genus == nil || item.Subfamily == nil || item.RegionsSummary == nil {
			t.Fatalf("missing member data %+v", item)
		}
		status, err := s.ReportedStatus(ctx, item.ID)
		if err != nil {
			t.Fatal(err)
		}
		if status.ReportedStatus == nil {
			if item.ReportedStatus != nil {
				t.Fatal("invented status")
			}
		} else {
			if item.ReportedStatus == nil || item.ReportedStatus.Code != *status.ReportedStatus.Code {
				t.Fatalf("status mismatch %s", item.ID)
			}
			sums[item.ReportedStatus.Code]++
		}
	}
	for _, group := range stats.ReportedStatusCounts {
		if sums[group.Code] != group.SpeciesCount {
			t.Fatalf("status counts %+v", group)
		}
	}
	regions, err := s.TaxonRegions(ctx, root, f)
	if err != nil {
		t.Fatal(err)
	}
	if regions.Page.Total == 0 || regions.Page.Total < int64(len(regions.Items)) {
		t.Fatal("invalid region counts")
	}
	for _, r := range regions.Items {
		if r.SpeciesCount <= 0 || r.ReportedSpeciesCount > r.SpeciesCount || r.UncertainSpeciesCount > r.SpeciesCount {
			t.Fatalf("bad region %+v", r)
		}
	}
	detail, err := s.Species(ctx, "mdd:1005979")
	if err != nil {
		t.Fatal(err)
	}
	if detail.SubspeciesRaw == nil || detail.Aliases == nil {
		t.Fatalf("missing extended fields %+v", detail)
	}
	for _, predicate := range []string{"subspeciesRaw", "taxonomyNotes", "typeLocalityPoint"} {
		// A valid predicate with no matching fact must still return a valid empty page.
		_, err := s.SpeciesEvidence(ctx, detail.ID, model.EvidenceFilter{Predicate: predicate, Page: 1, PageSize: 100})
		if err != nil {
			t.Fatal(err)
		}
	}
	evidence, err := s.TaxonEvidence(ctx, root, model.EvidenceFilter{Page: 1, PageSize: 100})
	if err != nil || evidence.Page.Total == 0 {
		t.Fatalf("evidence %+v %v", evidence, err)
	}
	f.Page = 10000
	empty, err := s.TaxonSpecies(ctx, root, f)
	if err != nil || len(empty.Items) != 0 || empty.Page.Total != members.Page.Total {
		t.Fatalf("pagination %+v %v", empty, err)
	}
	f.Page = 1
	f.RegionID = "iso3166:CN"
	filtered, err := s.TaxonSpecies(ctx, root, f)
	if err != nil || filtered.Page.Total == 0 {
		t.Fatalf("filtered %+v %v", filtered.Page, err)
	}
}
