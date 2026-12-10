package service

import (
	"context"
	"errors"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
	"testing"
)

type sidebarRepo struct {
	fixtureRepo
	members []model.TaxonRecord
	dist    []model.SidebarDistribution
}

func (r sidebarRepo) TaxonSpecies(context.Context, string, model.SidebarFilter) ([]string, model.Page, error) {
	ids := []string{}
	for _, m := range r.members {
		ids = append(ids, m.ID)
	}
	return ids, model.Page{Number: 1, Size: 20, Total: int64(len(r.members))}, nil
}
func (r sidebarRepo) SidebarDistributions(context.Context, []string) ([]model.SidebarDistribution, error) {
	return r.dist, nil
}
func TestSidebarAggregation(t *testing.T) {
	mk := func(id, rank, parent string) model.TaxonRecord {
		return model.TaxonRecord{SpeciesDetail: model.SpeciesDetail{Species: model.Species{Taxon: model.Taxon{ID: id, Rank: rank, ScientificName: id}}}, ParentID: parent}
	}
	rows := []model.TaxonRecord{mk("f", "family", ""), mk("sf", "subfamily", "f"), mk("g", "genus", "sf"), mk("wild", "species", "g"), mk("cat", "species", "g"), mk("unknown", "species", "g"), mk("empty", "genus", "sf")}
	no, yes := false, true
	rows[3].IsDomestic = &no
	rows[4].IsDomestic = &yes
	rows[3].ReportedStatus = &model.StatusSummary{Code: "NE"}
	rows[4].ReportedStatus = &model.StatusSummary{Code: "DD"}
	s := NewCatalog(fixtureRepo{rows})
	ctx := context.Background()
	all, err := s.TaxonStats(ctx, "f", model.SidebarFilter{SpeciesFilter: model.SpeciesFilter{IncludeDomestic: true}})
	if err != nil || all.Counts.Species != 3 || all.Counts.Subfamilies != 1 || all.Counts.Genera != 2 || all.Counts.WildSpecies != 1 || all.Counts.DomesticSpecies != 1 || all.Counts.UnknownDomesticSpecies != 1 || all.MissingReportedStatusCount != 1 || len(all.SpeciesByChild) != 1 || all.SpeciesByChild[0].SpeciesCount != 3 {
		t.Fatalf("stats %+v %v", all, err)
	}
	status := map[string]int{}
	for _, c := range all.ReportedStatusCounts {
		status[c.Code] = c.SpeciesCount
	}
	if status["NE"] != 1 || status["DD"] != 1 {
		t.Fatal(status)
	}
	wild, err := s.TaxonStats(ctx, "g", model.SidebarFilter{})
	if err != nil || wild.Counts.Species != 1 || len(wild.SpeciesByChild) != 3 {
		t.Fatalf("wild %+v %v", wild, err)
	}
	for _, id := range []string{"missing", "wild"} {
		if _, err := s.TaxonStats(ctx, id, model.SidebarFilter{}); !errors.Is(err, ErrNotFound) {
			t.Fatal(err)
		}
	}
	detail, err := s.Taxon(ctx, "sf")
	if err != nil || len(detail.TaxonomyPath) != 1 || detail.Children[0].SpeciesCount != 0 || detail.Children[1].SpeciesCount != 3 {
		t.Fatalf("detail %+v %v", detail, err)
	}
	repo := sidebarRepo{fixtureRepo: fixtureRepo{rows}, members: []model.TaxonRecord{rows[3]}}
	for _, presence := range []string{"reported", "uncertain", "reported"} {
		repo.dist = append(repo.dist, model.SidebarDistribution{SpeciesID: "wild", Region: model.Region{ID: "CN", Kind: "country"}, Presence: presence})
	}
	repo.dist = append(repo.dist, model.SidebarDistribution{SpeciesID: "wild", Region: model.Region{ID: "Asia", Kind: "continent"}, Presence: "reported"})
	members, err := NewCatalog(repo).TaxonSpecies(ctx, "g", model.SidebarFilter{IncludeStatus: true, IncludeRegions: true})
	if err != nil {
		t.Fatal(err)
	}
	item := members.Items[0]
	summary := item.RegionsSummary
	if item.Genus.ID != "g" || item.Subfamily.ID != "sf" || item.ReportedStatus.Code != "NE" || summary.CountryCount != 1 || summary.ReportedCountryCount != 1 || summary.UncertainCountryCount != 1 || len(summary.Continents) != 1 {
		t.Fatalf("member %+v summary %+v", item, summary)
	}
}
