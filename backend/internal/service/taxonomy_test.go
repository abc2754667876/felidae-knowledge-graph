package service

import (
	"context"
	"errors"
	"testing"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
)

type fixtureRepo struct{ rows []model.TaxonRecord }

func (r fixtureRepo) Taxa(context.Context) ([]model.TaxonRecord, error) {
	return append([]model.TaxonRecord{}, r.rows...), nil
}
func (r fixtureRepo) ListSpecies(context.Context, model.SpeciesFilter) (model.SpeciesList, error) {
	return model.SpeciesList{}, nil
}
func TestCatalogHierarchy(t *testing.T) {
	zh, en := "猫科", "Cat"
	yes := true
	mk := func(id, rank, parent string) model.TaxonRecord {
		return model.TaxonRecord{SpeciesDetail: model.SpeciesDetail{Species: model.Species{Taxon: model.Taxon{ID: id, Rank: rank, ScientificName: id}}}, ParentID: parent}
	}
	rows := []model.TaxonRecord{mk("root", "family", ""), mk("genus", "genus", "root"), mk("species", "species", "genus"), mk("aaa", "species", "genus")}
	rows[0].NameZh = &zh
	rows[1].NameEn = &en
	rows[2].IsDomestic = &yes
	s := NewCatalog(fixtureRepo{rows})
	ctx := context.Background()
	detail, err := s.Species(ctx, "species")
	if err != nil {
		t.Fatal(err)
	}
	if len(detail.TaxonomyPath) != 2 || detail.TaxonomyPath[0].DisplayName != zh || detail.TaxonomyPath[1].DisplayName != en || detail.DisplayName != "species" || detail.NameZh != nil || !*detail.IsDomestic {
		t.Fatalf("bad detail %+v", detail)
	}
	tree, err := s.Taxonomy(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(tree.Items) != 1 || len(tree.Items[0].Children) != 1 || tree.Items[0].Children[0].Children[0].ID != "aaa" || tree.Items[0].Children[0].Children[0].Children == nil {
		t.Fatalf("bad tree %+v", tree)
	}
	taxon, err := s.Taxon(ctx, "genus")
	if err != nil || taxon.Parent.ID != "root" || len(taxon.Children) != 2 {
		t.Fatalf("bad taxon %+v %v", taxon, err)
	}
	root, _ := s.Taxon(ctx, "root")
	if root.Parent != nil {
		t.Fatal("root has parent")
	}
	for _, id := range []string{"missing", "root"} {
		if _, err := s.Species(ctx, id); !errors.Is(err, ErrNotFound) {
			t.Fatal(err)
		}
	}
	if _, err := s.Taxon(ctx, "species"); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
	list, err := s.ListSpecies(ctx, model.SpeciesFilter{})
	if err != nil || list.Items == nil {
		t.Fatal("null items")
	}
}

func (r fixtureRepo) ListRegions(context.Context, model.RegionFilter) (model.RegionList, error) {
	return model.RegionList{}, nil
}
func (r fixtureRepo) SpeciesRegions(context.Context, string, model.RegionFilter) (model.DistributionList, error) {
	return model.DistributionList{}, nil
}

func (s fixtureRepo) SpeciesEvidence(context.Context, string, model.EvidenceFilter) (model.EvidenceList, error) {
	return model.EvidenceList{}, nil
}

func (s fixtureRepo) ListSources(context.Context, model.EvidenceFilter) (model.SourceList, error) {
	return model.SourceList{}, nil
}

func (s fixtureRepo) ListReleases(context.Context, model.EvidenceFilter) (model.ReleaseList, error) {
	return model.ReleaseList{}, nil
}

func (r fixtureRepo) TaxonSpecies(context.Context, string, model.SidebarFilter) ([]string, model.Page, error) {
	return nil, model.Page{}, nil
}
func (r fixtureRepo) TaxonRegions(context.Context, []string, model.SidebarFilter) (model.TaxonRegionList, error) {
	return model.TaxonRegionList{}, nil
}
func (r fixtureRepo) SidebarDistributions(context.Context, []string) ([]model.SidebarDistribution, error) {
	return nil, nil
}
func (r fixtureRepo) TaxonEvidence(context.Context, string, model.EvidenceFilter) (model.EvidenceList, error) {
	return model.EvidenceList{}, nil
}
