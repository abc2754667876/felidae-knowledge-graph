package service

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
)

type graphFixture struct {
	fixtureRepo
	distributions []model.Distribution
	err           error
	calls         int
}

func (r *graphFixture) SpeciesRegions(_ context.Context, _ string, f model.RegionFilter) (model.DistributionList, error) {
	r.calls++
	start := (f.Page - 1) * f.PageSize
	end := min(start+f.PageSize, len(r.distributions))
	start = min(start, end)
	return model.DistributionList{Items: r.distributions[start:end], Page: model.Page{Total: int64(len(r.distributions))}}, r.err
}
func graphRows() []model.TaxonRecord {
	rows := []model.TaxonRecord{}
	parent := ""
	for _, rank := range []string{"family", "subfamily", "genus", "species"} {
		rows = append(rows, model.TaxonRecord{SpeciesDetail: model.SpeciesDetail{Species: model.Species{Taxon: model.Taxon{ID: rank, Rank: rank, ScientificName: rank}}}, ParentID: parent})
		parent = rank
	}
	return rows
}
func TestGraphExpansionAndLimits(t *testing.T) {
	r := &graphFixture{fixtureRepo: fixtureRepo{graphRows()}}
	r.distributions = []model.Distribution{{Region: model.Region{ID: "cn", Kind: "country"}, PresenceQualifier: "uncertain"}, {Region: model.Region{ID: "cn", Kind: "country"}, PresenceQualifier: "reported"}}
	s := NewCatalog(r)
	ctx := context.Background()
	g, err := s.SpeciesGraph(ctx, "species", model.GraphInclude{Taxonomy: true, Regions: true})
	if err != nil || len(g.Nodes) != 5 || len(g.Edges) != 5 || g.Truncated {
		t.Fatalf("%+v %v", g, err)
	}
	if g.Edges[0].Source != "species" || g.Edges[0].Target != "genus" || g.Edges[2].Target != "family" || g.Edges[3].PresenceQualifier != "uncertain" {
		t.Fatal(g.Edges)
	}
	g, err = s.SpeciesGraph(ctx, "species", model.GraphInclude{Taxonomy: true})
	if err != nil || len(g.Nodes) != 4 || len(g.Edges) != 3 || r.calls != 1 {
		t.Fatalf("%+v %v calls=%d", g, err, r.calls)
	}
	for _, id := range []string{"missing", "genus"} {
		if _, err = s.SpeciesGraph(ctx, id, model.GraphInclude{}); !errors.Is(err, ErrNotFound) {
			t.Fatal(err)
		}
	}
	r.distributions = nil
	for i := 0; i < 300; i++ {
		r.distributions = append(r.distributions, model.Distribution{Region: model.Region{ID: fmt.Sprint(i), Kind: "country"}, PresenceQualifier: "reported"})
	}
	g, err = s.SpeciesGraph(ctx, "species", model.GraphInclude{Taxonomy: true, Regions: true})
	if err != nil || !g.Truncated || len(g.Nodes) != model.GraphMaxNodes || len(g.Edges) > model.GraphMaxEdges {
		t.Fatalf("%+v %v", g, err)
	}
	r.distributions = r.distributions[:196]
	g, err = s.SpeciesGraph(ctx, "species", model.GraphInclude{Taxonomy: true, Regions: true})
	if err != nil || g.Truncated || len(g.Nodes) != 200 {
		t.Fatalf("boundary truncated=%v nodes=%d %v", g.Truncated, len(g.Nodes), err)
	}
	// Different qualifiers share nodes but still consume separate edge slots.
	r.distributions = nil
	for i := 0; i < 300; i++ {
		r.distributions = append(r.distributions, model.Distribution{Region: model.Region{ID: fmt.Sprint(i / 2), Kind: "country"}, PresenceQualifier: "reported"})
	}
	g, err = s.SpeciesGraph(ctx, "species", model.GraphInclude{Regions: true})
	if err != nil || !g.Truncated || len(g.Edges) != model.GraphMaxEdges {
		t.Fatalf("edge limit %d %v", len(g.Edges), err)
	}
	r.err = ErrDatabaseUnavailable
	if _, err = s.SpeciesGraph(ctx, "species", model.GraphInclude{Regions: true}); !errors.Is(err, ErrDatabaseUnavailable) {
		t.Fatal(err)
	}
}
func TestStatsPublicProjection(t *testing.T) {
	rows := graphRows()
	wild := false
	domestic := true
	rows[3].IsDomestic = &wild
	extra := rows[3]
	extra.ID = "cat"
	extra.IsDomestic = &domestic
	rows = append(rows, extra)
	extra.ID = "unknown"
	extra.IsDomestic = nil
	rows = append(rows, extra)
	s := NewCatalog(fixtureRepo{rows})
	result, err := s.Stats(context.Background())
	if err != nil || result.Counts.Species != 3 || result.Counts.WildSpecies != 1 || result.Counts.DomesticSpecies != 1 || result.Counts.UnknownDomesticSpecies != 1 || result.Counts.Genera != 1 || result.Counts.Subfamilies != 1 || result.Counts.Families != 1 || result.SpeciesByGenus[0].SpeciesCount != 3 || result.SpeciesBySubfamily[0].SpeciesCount != 3 {
		t.Fatalf("%+v %v", result, err)
	}
	rows[2].ParentID = "species"
	if _, err = NewCatalog(fixtureRepo{rows}).Stats(context.Background()); err == nil {
		t.Fatal("cycle accepted")
	}
	empty, err := NewCatalog(fixtureRepo{}).Stats(context.Background())
	if err != nil || empty.SpeciesByGenus == nil || empty.SpeciesBySubfamily == nil {
		t.Fatal(empty, err)
	}
}
