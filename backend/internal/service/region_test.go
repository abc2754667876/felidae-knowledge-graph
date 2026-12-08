package service

import (
	"context"
	"errors"
	"testing"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
)

type regionFixture struct {
	fixtureRepo
	regions       []model.Region
	distributions []model.Distribution
	speciesFilter model.SpeciesFilter
	speciesCalls  int
	err           error
}

func (r *regionFixture) ListRegions(_ context.Context, f model.RegionFilter) (model.RegionList, error) {
	items := []model.Region{}
	for _, item := range r.regions {
		if f.ID == "" || f.ID == item.ID {
			items = append(items, item)
		}
	}
	return model.RegionList{Items: items}, r.err
}
func (r *regionFixture) SpeciesRegions(context.Context, string, model.RegionFilter) (model.DistributionList, error) {
	return model.DistributionList{Items: r.distributions}, r.err
}
func (r *regionFixture) ListSpecies(_ context.Context, f model.SpeciesFilter) (model.SpeciesList, error) {
	r.speciesFilter = f
	r.speciesCalls++
	return model.SpeciesList{}, r.err
}
func TestRegionService(t *testing.T) {
	ctx := context.Background()
	zh, en, blank := "中国", "China", " "
	r := &regionFixture{regions: []model.Region{{ID: "cn", NameZh: &zh, NameEn: &en}, {ID: "en", NameZh: &blank, NameEn: &en}, {ID: "unknown"}}}
	s := NewCatalog(r)
	regions, err := s.ListRegions(ctx, model.RegionFilter{})
	if err != nil || regions.Items[0].DisplayName != zh || regions.Items[1].DisplayName != en || regions.Items[2].DisplayName != "unknown" {
		t.Fatalf("names %+v %v", regions, err)
	}
	f := model.SpeciesFilter{Presence: "uncertain", IncludeDomestic: true, Page: 2, PageSize: 7}
	result, err := s.RegionSpecies(ctx, "cn", f)
	if err != nil || result.Items == nil || r.speciesFilter.RegionID != "cn" || r.speciesFilter.Presence != "uncertain" || !r.speciesFilter.IncludeDomestic || r.speciesFilter.Page != 2 {
		t.Fatalf("region species %+v %v", r.speciesFilter, err)
	}
	if _, err = s.RegionSpecies(ctx, "missing", f); !errors.Is(err, ErrNotFound) || r.speciesCalls != 1 {
		t.Fatalf("unknown region %v calls %d", err, r.speciesCalls)
	}
	r.distributions = []model.Distribution{{Region: r.regions[0], PresenceQualifier: "uncertain"}}
	d, err := s.SpeciesRegions(ctx, "sp", model.RegionFilter{})
	if err != nil || d.Items[0].DisplayName != zh || d.Items[0].Evidence == nil || d.Items[0].PresenceQualifier != "uncertain" {
		t.Fatalf("distribution %+v %v", d, err)
	}
	r.err = ErrDatabaseUnavailable
	if _, err = s.RegionSpecies(ctx, "cn", f); !errors.Is(err, ErrDatabaseUnavailable) || r.speciesCalls != 1 {
		t.Fatalf("database error %v", err)
	}
}
