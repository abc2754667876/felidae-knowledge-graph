package service

import (
	"context"
	"errors"
	"sort"
	"strings"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
)

var ErrNotFound = errors.New("resource not found")
var ErrDatabaseUnavailable = errors.New("database unavailable")

type Repository interface {
	TaxonEvidence(context.Context, string, model.EvidenceFilter) (model.EvidenceList, error)
	TaxonSpecies(context.Context, string, model.SidebarFilter) ([]string, model.Page, error)
	SidebarDistributions(context.Context, []string) ([]model.SidebarDistribution, error)
	TaxonRegions(context.Context, []string, model.SidebarFilter) (model.TaxonRegionList, error)
	SpeciesEvidence(context.Context, string, model.EvidenceFilter) (model.EvidenceList, error)
	ListSources(context.Context, model.EvidenceFilter) (model.SourceList, error)
	ListReleases(context.Context, model.EvidenceFilter) (model.ReleaseList, error)
	ListSpecies(context.Context, model.SpeciesFilter) (model.SpeciesList, error)
	Taxa(context.Context) ([]model.TaxonRecord, error)
	ListRegions(context.Context, model.RegionFilter) (model.RegionList, error)
	SpeciesRegions(context.Context, string, model.RegionFilter) (model.DistributionList, error)
}
type Catalog struct{ repo Repository }

func NewCatalog(repo Repository) *Catalog { return &Catalog{repo: repo} }
func name(t *model.Taxon) {
	t.DisplayName = t.ScientificName
	for _, v := range []*string{t.NameEn, t.NameZh} {
		if v != nil && strings.TrimSpace(*v) != "" {
			t.DisplayName = *v
		}
	}
}
func (s *Catalog) ListSpecies(ctx context.Context, f model.SpeciesFilter) (model.SpeciesList, error) {
	result, err := s.repo.ListSpecies(ctx, f)
	if err != nil {
		return result, err
	}
	if result.Items == nil {
		result.Items = []model.Species{}
	}
	for i := range result.Items {
		name(&result.Items[i].Taxon)
	}
	return result, nil
}
func (s *Catalog) records(ctx context.Context) ([]model.TaxonRecord, error) {
	rows, err := s.repo.Taxa(ctx)
	for i := range rows {
		name(&rows[i].Taxon)
	}
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].ScientificName == rows[j].ScientificName {
			return rows[i].ID < rows[j].ID
		}
		return rows[i].ScientificName < rows[j].ScientificName
	})
	return rows, err
}
func (s *Catalog) Species(ctx context.Context, id string) (model.SpeciesDetail, error) {
	rows, err := s.records(ctx)
	if err != nil {
		return model.SpeciesDetail{}, err
	}
	byID := map[string]model.TaxonRecord{}
	for _, r := range rows {
		byID[r.ID] = r
	}
	row, ok := byID[id]
	if !ok || row.Rank != "species" {
		return model.SpeciesDetail{}, ErrNotFound
	}
	result := row.SpeciesDetail
	if result.Aliases == nil {
		result.Aliases = []string{}
	}
	result.TaxonomyVersion = model.TaxonomyVersion
	result.TaxonomyPath = []model.Taxon{}
	parent := row.ParentID
	seen := map[string]bool{id: true}
	for parent != "" {
		r, ok := byID[parent]
		if !ok || seen[parent] {
			return model.SpeciesDetail{}, errors.New("invalid taxonomy path")
		}
		seen[parent] = true
		result.TaxonomyPath = append([]model.Taxon{r.Taxon}, result.TaxonomyPath...)
		parent = r.ParentID
	}
	return result, nil
}
func (s *Catalog) Taxonomy(ctx context.Context) (model.Taxonomy, error) {
	result := model.Taxonomy{TaxonomyVersion: model.TaxonomyVersion, Items: []*model.TaxonomyNode{}}
	rows, err := s.records(ctx)
	if err != nil {
		return result, err
	}
	nodes := map[string]*model.TaxonomyNode{}
	for _, r := range rows {
		nodes[r.ID] = &model.TaxonomyNode{Taxon: r.Taxon, Children: []*model.TaxonomyNode{}}
	}
	for _, r := range rows {
		node := nodes[r.ID]
		if r.ParentID == "" {
			result.Items = append(result.Items, node)
		} else if p := nodes[r.ParentID]; p != nil {
			p.Children = append(p.Children, node)
		}
	}
	return result, nil
}
func (s *Catalog) Taxon(ctx context.Context, id string) (model.TaxonDetail, error) {
	rows, err := s.records(ctx)
	if err != nil {
		return model.TaxonDetail{}, err
	}
	byID := map[string]model.TaxonRecord{}
	for _, r := range rows {
		byID[r.ID] = r
	}
	row, ok := byID[id]
	if !ok || row.Rank == "species" {
		return model.TaxonDetail{}, ErrNotFound
	}
	result := model.TaxonDetail{Taxon: row.Taxon, TaxonomyVersion: model.TaxonomyVersion, Children: []model.SpeciesGroup{}}
	result.TaxonomyPath, err = ancestors(row, byID)
	if err != nil {
		return result, err
	}

	if p, ok := byID[row.ParentID]; ok {
		result.Parent = &p.Taxon
	}
	for _, r := range rows {
		if r.ParentID == id {
			count := 0
			if r.Rank == "species" {
				count = 1
			} else {
				members, err := descendants(rows, r.ID, true)
				if err != nil {
					return result, err
				}
				for _, m := range members {
					if m.Rank == "species" {
						count++
					}
				}
			}
			result.Children = append(result.Children, model.SpeciesGroup{Taxon: r.Taxon, SpeciesCount: count})
		}
	}
	return result, nil
}
