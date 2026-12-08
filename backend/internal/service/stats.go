package service

import (
	"context"
	"fmt"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
)

func (s *Catalog) Stats(ctx context.Context) (model.Statistics, error) {
	result := model.Statistics{TaxonomyVersion: model.TaxonomyVersion, SpeciesBySubfamily: []model.SpeciesGroup{}, SpeciesByGenus: []model.SpeciesGroup{}}
	rows, err := s.records(ctx)
	if err != nil {
		return result, err
	}
	byID := map[string]model.TaxonRecord{}
	counts := map[string]int{}
	for _, r := range rows {
		byID[r.ID] = r
	}
	for _, r := range rows {
		switch r.Rank {
		case "family":
			result.Counts.Families++
		case "subfamily":
			result.Counts.Subfamilies++
		case "genus":
			result.Counts.Genera++
		case "species":
			result.Counts.Species++
			if r.IsDomestic == nil {
				result.Counts.UnknownDomesticSpecies++
			} else if *r.IsDomestic {
				result.Counts.DomesticSpecies++
			} else {
				result.Counts.WildSpecies++
			}
			parent := r.ParentID
			seen := map[string]bool{r.ID: true}
			for parent != "" {
				p, ok := byID[parent]
				if !ok || seen[parent] {
					return result, fmt.Errorf("invalid taxonomy path")
				}
				seen[parent] = true
				counts[parent]++
				parent = p.ParentID
			}
		}
	}
	for _, r := range rows {
		group := model.SpeciesGroup{Taxon: r.Taxon, SpeciesCount: counts[r.ID]}
		if r.Rank == "genus" {
			result.SpeciesByGenus = append(result.SpeciesByGenus, group)
		}
		if r.Rank == "subfamily" {
			result.SpeciesBySubfamily = append(result.SpeciesBySubfamily, group)
		}
	}
	for _, kind := range []string{"country", "continent"} {
		list, err := s.ListRegions(ctx, model.RegionFilter{Kind: kind, Page: 1, PageSize: 1})
		if err != nil {
			return result, err
		}
		if kind == "country" {
			result.Counts.Countries = list.Page.Total
		} else {
			result.Counts.Continents = list.Page.Total
		}
	}
	return result, nil
}
