package service

import (
	"context"
	"fmt"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
)

func recordMap(rows []model.TaxonRecord) map[string]model.TaxonRecord {
	out := map[string]model.TaxonRecord{}
	for _, r := range rows {
		out[r.ID] = r
	}
	return out
}
func ancestors(row model.TaxonRecord, byID map[string]model.TaxonRecord) ([]model.Taxon, error) {
	out := []model.Taxon{}
	seen := map[string]bool{row.ID: true}
	for id := row.ParentID; id != ""; {
		p, ok := byID[id]
		if !ok || seen[id] {
			return nil, fmt.Errorf("invalid taxonomy path")
		}
		seen[id] = true
		out = append([]model.Taxon{p.Taxon}, out...)
		id = p.ParentID
	}
	return out, nil
}
func descendants(rows []model.TaxonRecord, id string, domestic bool) ([]model.TaxonRecord, error) {
	byID := recordMap(rows)
	root, ok := byID[id]
	if !ok || (root.Rank != "family" && root.Rank != "subfamily" && root.Rank != "genus") {
		return nil, ErrNotFound
	}
	out := []model.TaxonRecord{}
	for _, r := range rows {
		if r.Rank == "species" && !domestic && (r.IsDomestic == nil || *r.IsDomestic) {
			continue
		}
		path, err := ancestors(r, byID)
		if err != nil {
			return nil, err
		}
		for _, p := range path {
			if p.ID == id {
				out = append(out, r)
				break
			}
		}
	}
	return out, nil
}
func (s *Catalog) TaxonStats(ctx context.Context, id string, f model.SidebarFilter) (model.TaxonStatistics, error) {
	result := model.TaxonStatistics{TaxonID: id, TaxonomyVersion: model.TaxonomyVersion, IncludeDomestic: f.IncludeDomestic, SpeciesByChild: []model.SpeciesGroup{}, ReportedStatusCounts: []model.StatusCount{}}
	rows, err := s.records(ctx)
	if err != nil {
		return result, err
	}
	members, err := descendants(rows, id, f.IncludeDomestic)
	if err != nil {
		return result, err
	}
	byID := recordMap(rows)
	byChild := map[string]int{}
	statusCounts := map[string]int{}
	for _, r := range members {
		switch r.Rank {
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
			if r.ReportedStatus == nil {
				result.MissingReportedStatusCount++
			} else {
				statusCounts[r.ReportedStatus.Code]++
			}
			path, err := ancestors(r, byID)
			if err != nil {
				return result, err
			}
			branch := r.ID
			for _, p := range path {
				if byID[p.ID].ParentID == id {
					branch = p.ID
					break
				}
			}
			byChild[branch]++
		}
	}
	for _, r := range rows {
		if r.ParentID == id {
			result.SpeciesByChild = append(result.SpeciesByChild, model.SpeciesGroup{Taxon: r.Taxon, SpeciesCount: byChild[r.ID]})
		}
	}
	for _, code := range []string{"EX", "EW", "CR", "EN", "VU", "NT", "LC", "DD", "NE"} {
		result.ReportedStatusCounts = append(result.ReportedStatusCounts, model.StatusCount{Code: code, SpeciesCount: statusCounts[code]})
	}
	return result, nil
}
func (s *Catalog) TaxonSpecies(ctx context.Context, id string, f model.SidebarFilter) (model.TaxonMemberList, error) {
	result := model.TaxonMemberList{Items: []model.TaxonMember{}}
	rows, err := s.records(ctx)
	if err != nil {
		return result, err
	}
	if _, err = descendants(rows, id, f.IncludeDomestic); err != nil {
		return result, err
	}
	members, page, err := s.repo.TaxonSpecies(ctx, id, f)
	if err != nil {
		return result, err
	}
	result.Page = page
	byID := recordMap(rows)
	indices := map[string]int{}
	ids := []string{}
	for _, memberID := range members {
		r, ok := byID[memberID]
		if !ok || r.Rank != "species" {
			return result, fmt.Errorf("invalid public member")
		}
		name(&r.Taxon)
		item := model.TaxonMember{Species: r.Species, TaxonomyFlagged: r.TaxonomyFlagged}
		path, err := ancestors(r, byID)
		if err != nil {
			return result, err
		}
		for _, p := range path {
			p := p
			switch p.Rank {
			case "genus":
				item.Genus = &p
			case "subfamily":
				item.Subfamily = &p
			}
		}
		if f.IncludeStatus {
			item.ReportedStatus = r.ReportedStatus
		}
		if f.IncludeRegions {
			item.RegionsSummary = &model.RegionsSummary{Continents: []model.Region{}}
		}
		indices[r.ID] = len(result.Items)
		ids = append(ids, r.ID)
		result.Items = append(result.Items, item)
	}
	if f.IncludeRegions && len(ids) > 0 {
		distributions, err := s.repo.SidebarDistributions(ctx, ids)
		if err != nil {
			return result, err
		}
		// Separate sets prevent repeated evidence and overlapping qualifiers from
		// inflating country totals.
		sets := map[string]map[string]bool{}
		for _, d := range distributions {
			i, ok := indices[d.SpeciesID]
			if !ok {
				continue
			}
			regionName(&d.Region)
			summary := result.Items[i].RegionsSummary
			key := d.SpeciesID
			if sets[key] == nil {
				sets[key] = map[string]bool{}
			}
			seen := sets[key]
			rid := d.Region.ID
			if d.Region.Kind == "continent" && !seen["continent:"+rid] {
				summary.Continents = append(summary.Continents, d.Region)
				seen["continent:"+rid] = true
			}
			if d.Region.Kind == "country" {
				if !seen["country:"+rid] {
					summary.CountryCount++
					seen["country:"+rid] = true
				}
				if !seen[d.Presence+":"+rid] {
					if d.Presence == "reported" {
						summary.ReportedCountryCount++
					} else if d.Presence == "uncertain" {
						summary.UncertainCountryCount++
					}
					seen[d.Presence+":"+rid] = true
				}
			}
		}
	}
	return result, nil
}
func (s *Catalog) TaxonRegions(ctx context.Context, id string, f model.SidebarFilter) (model.TaxonRegionList, error) {
	rows, err := s.records(ctx)
	if err != nil {
		return model.TaxonRegionList{}, err
	}
	members, err := descendants(rows, id, f.IncludeDomestic)
	if err != nil {
		return model.TaxonRegionList{}, err
	}
	ids := []string{}
	for _, r := range members {
		if r.Rank == "species" {
			ids = append(ids, r.ID)
		}
	}
	result, err := s.repo.TaxonRegions(ctx, ids, f)
	if result.Items == nil {
		result.Items = []model.TaxonRegion{}
	}
	for i := range result.Items {
		regionName(&result.Items[i].Region)
	}
	return result, err
}
func (s *Catalog) TaxonEvidence(ctx context.Context, id string, f model.EvidenceFilter) (model.EvidenceList, error) {
	return s.repo.TaxonEvidence(ctx, id, f)
}
