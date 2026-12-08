package service

import (
	"context"
	"errors"
	"testing"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
)

type evidenceFixture struct {
	fixtureRepo
	items []model.Evidence
	err   error
}

func (f evidenceFixture) SpeciesEvidence(_ context.Context, _ string, p model.EvidenceFilter) (model.EvidenceList, error) {
	start := (p.Page - 1) * p.PageSize
	end := start + p.PageSize
	if start > len(f.items) {
		start = len(f.items)
	}
	if end > len(f.items) {
		end = len(f.items)
	}
	return model.EvidenceList{Items: f.items[start:end], Page: model.Page{Total: int64(len(f.items))}}, f.err
}
func TestReportedStatus(t *testing.T) {
	ctx := context.Background()
	s := NewCatalog(evidenceFixture{})
	empty, err := s.ReportedStatus(ctx, "species")
	if err != nil || empty.ReportedStatus != nil || empty.SpeciesID != "species" {
		t.Fatal(empty, err)
	}
	code, raw, asName := "NT", "NT (as Leopardus colocolo)", "Leopardus colocolo"
	items := make([]model.Evidence, 102)
	for i := range items {
		items[i] = model.Evidence{DistributionEvidence: model.DistributionEvidence{StatementID: "a"}, ReportedCode: &code, RawValue: &raw, AsName: &asName}
	}
	items[101].StatementID = "b"
	s = NewCatalog(evidenceFixture{items: items})
	r, err := s.ReportedStatus(ctx, "species")
	if err != nil || *r.ReportedStatus.Code != "NT" || *r.ReportedStatus.RawValue != raw || *r.ReportedStatus.AsName != asName || len(r.ReportedStatus.Evidence) != 101 {
		t.Fatal(r, err)
	}
	s = NewCatalog(evidenceFixture{err: ErrNotFound})
	if _, err = s.ReportedStatus(ctx, "missing"); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
}
