package service

import (
	"context"
	"strings"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
)

func regionName(r *model.Region) {
	r.DisplayName = r.ID
	for _, v := range []*string{r.NameEn, r.NameZh} {
		if v != nil && strings.TrimSpace(*v) != "" {
			r.DisplayName = *v
		}
	}
}
func (s *Catalog) ListRegions(ctx context.Context, f model.RegionFilter) (model.RegionList, error) {
	result, err := s.repo.ListRegions(ctx, f)
	if result.Items == nil {
		result.Items = []model.Region{}
	}
	for i := range result.Items {
		regionName(&result.Items[i])
	}
	return result, err
}
func (s *Catalog) Region(ctx context.Context, id string) (model.Region, error) {
	result, err := s.ListRegions(ctx, model.RegionFilter{ID: id, Page: 1, PageSize: 1})
	if err != nil {
		return model.Region{}, err
	}
	if len(result.Items) == 0 {
		return model.Region{}, ErrNotFound
	}
	return result.Items[0], nil
}
func (s *Catalog) RegionSpecies(ctx context.Context, id string, f model.SpeciesFilter) (model.SpeciesList, error) {
	if _, err := s.Region(ctx, id); err != nil {
		return model.SpeciesList{}, err
	}
	f.RegionID = id
	return s.ListSpecies(ctx, f)
}
func (s *Catalog) SpeciesRegions(ctx context.Context, id string, f model.RegionFilter) (model.DistributionList, error) {
	result, err := s.repo.SpeciesRegions(ctx, id, f)
	if result.Items == nil {
		result.Items = []model.Distribution{}
	}
	for i := range result.Items {
		regionName(&result.Items[i].Region)
		if result.Items[i].Evidence == nil {
			result.Items[i].Evidence = []model.DistributionEvidence{}
		}
	}
	return result, err
}
