package service

import (
	"context"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
)

func (s *Catalog) SpeciesEvidence(ctx context.Context, id string, f model.EvidenceFilter) (model.EvidenceList, error) {
	return s.repo.SpeciesEvidence(ctx, id, f)
}
func (s *Catalog) ReportedStatus(ctx context.Context, id string) (model.SpeciesReportedStatus, error) {
	result := model.SpeciesReportedStatus{SpeciesID: id}
	// Read all selected status evidence together; do not discard supporting records.
	list, err := s.repo.SpeciesEvidence(ctx, id, model.EvidenceFilter{Predicate: "reportedConservationStatus", Page: 1, PageSize: 100})
	if err != nil {
		return result, err
	}
	if len(list.Items) == 0 {
		return result, nil
	}
	e := list.Items[0]
	result.ReportedStatus = &model.ReportedStatus{Code: e.ReportedCode, RawValue: e.RawValue, AsName: e.AsName, TaxonNameAtSource: e.TaxonNameAtSource, SourceSnapshot: e.SourceSnapshot, SourceVersion: e.SourceVersion, Evidence: []model.DistributionEvidence{}}
	for page := 1; ; page++ {
		for _, item := range list.Items {
			if item.StatementID == e.StatementID {
				result.ReportedStatus.Evidence = append(result.ReportedStatus.Evidence, item.DistributionEvidence)
			}
		}
		if int64(page*100) >= list.Page.Total || list.Items[len(list.Items)-1].StatementID != e.StatementID {
			break
		}
		list, err = s.repo.SpeciesEvidence(ctx, id, model.EvidenceFilter{Predicate: "reportedConservationStatus", Page: page + 1, PageSize: 100})
		if err != nil {
			return result, err
		}
		if len(list.Items) == 0 {
			break
		}
	}
	return result, nil
}
func (s *Catalog) ListSources(ctx context.Context, f model.EvidenceFilter) (model.SourceList, error) {
	return s.repo.ListSources(ctx, f)
}
func (s *Catalog) ListReleases(ctx context.Context, f model.EvidenceFilter) (model.ReleaseList, error) {
	return s.repo.ListReleases(ctx, f)
}
