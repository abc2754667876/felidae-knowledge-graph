package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
)

type remoteCatalog struct {
	baseURL string
	client  *http.Client
}

// NewRemoteCatalog creates a read-only Catalog backed by a remote Felidae HTTP API,
// enabling local agent testing without a local Neo4j instance.
func NewRemoteCatalog(baseURL string) Catalog {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if !strings.HasSuffix(base, "/api/v1") {
		base += "/api/v1"
	}
	return &remoteCatalog{
		baseURL: base,
		client:  &http.Client{Timeout: 10 * time.Second},
	}
}

func (r *remoteCatalog) get(ctx context.Context, path string, query url.Values, target any) error {
	endpoint := r.baseURL + path
	if len(query) > 0 {
		endpoint += "?" + query.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return err
	}
	resp, err := r.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("remote catalog %s returned HTTP %d: %s", path, resp.StatusCode, strings.TrimSpace(string(body)))
	}
	var envelope struct {
		Data json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(body, &envelope); err != nil {
		return fmt.Errorf("decode envelope from %s: %w", path, err)
	}
	if err := json.Unmarshal(envelope.Data, target); err != nil {
		return fmt.Errorf("decode data from %s: %w", path, err)
	}
	return nil
}

func clampPageSize(n int) int {
	if n > 100 {
		return 100
	}
	return n
}

func (r *remoteCatalog) ListSpecies(ctx context.Context, f model.SpeciesFilter) (model.SpeciesList, error) {
	q := url.Values{}
	if f.Q != "" {
		q.Set("q", f.Q)
	}
	if f.GenusID != "" {
		q.Set("genusId", f.GenusID)
	}
	if f.SubfamilyID != "" {
		q.Set("subfamilyId", f.SubfamilyID)
	}
	if f.RegionID != "" {
		q.Set("regionId", f.RegionID)
	}
	if f.Presence != "" {
		q.Set("presence", f.Presence)
	}
	if f.ReportedStatus != "" {
		q.Set("reportedStatus", f.ReportedStatus)
	}
	if f.Sort != "" {
		q.Set("sort", f.Sort)
	}
	if f.IncludeDomestic {
		q.Set("includeDomestic", "true")
	}
	if f.Page > 0 {
		q.Set("page", strconv.Itoa(f.Page))
	}
	if f.PageSize > 0 {
		q.Set("pageSize", strconv.Itoa(clampPageSize(f.PageSize)))
	}
	var out model.SpeciesList
	err := r.get(ctx, "/species", q, &out)
	return out, err
}

func (r *remoteCatalog) Species(ctx context.Context, id string) (model.SpeciesDetail, error) {
	var out model.SpeciesDetail
	err := r.get(ctx, "/species/"+url.PathEscape(id), nil, &out)
	return out, err
}

func (r *remoteCatalog) Taxonomy(ctx context.Context) (model.Taxonomy, error) {
	var out model.Taxonomy
	err := r.get(ctx, "/taxonomy", nil, &out)
	return out, err
}

func (r *remoteCatalog) Taxon(ctx context.Context, id string) (model.TaxonDetail, error) {
	var out model.TaxonDetail
	err := r.get(ctx, "/taxa/"+url.PathEscape(id), nil, &out)
	return out, err
}

func (r *remoteCatalog) TaxonStats(ctx context.Context, id string, f model.SidebarFilter) (model.TaxonStatistics, error) {
	q := url.Values{}
	if f.IncludeDomestic {
		q.Set("includeDomestic", "true")
	}
	var out model.TaxonStatistics
	err := r.get(ctx, "/taxa/"+url.PathEscape(id)+"/stats", q, &out)
	return out, err
}

func (r *remoteCatalog) TaxonSpecies(ctx context.Context, id string, f model.SidebarFilter) (model.TaxonMemberList, error) {
	q := url.Values{}
	if f.IncludeDomestic {
		q.Set("includeDomestic", "true")
	}
	if f.Page > 0 {
		q.Set("page", strconv.Itoa(f.Page))
	}
	if f.PageSize > 0 {
		q.Set("pageSize", strconv.Itoa(clampPageSize(f.PageSize)))
	}
	var includes []string
	if f.IncludeStatus {
		includes = append(includes, "reportedStatus")
	}
	if f.IncludeRegions {
		includes = append(includes, "regionsSummary")
	}
	if len(includes) > 0 {
		q.Set("include", strings.Join(includes, ","))
	}
	var out model.TaxonMemberList
	err := r.get(ctx, "/taxa/"+url.PathEscape(id)+"/species", q, &out)
	return out, err
}

func (r *remoteCatalog) TaxonRegions(ctx context.Context, id string, f model.SidebarFilter) (model.TaxonRegionList, error) {
	q := url.Values{}
	if f.IncludeDomestic {
		q.Set("includeDomestic", "true")
	}
	if f.Page > 0 {
		q.Set("page", strconv.Itoa(f.Page))
	}
	if f.PageSize > 0 {
		q.Set("pageSize", strconv.Itoa(clampPageSize(f.PageSize)))
	}
	var out model.TaxonRegionList
	err := r.get(ctx, "/taxa/"+url.PathEscape(id)+"/regions", q, &out)
	return out, err
}

func (r *remoteCatalog) ListRegions(ctx context.Context, f model.RegionFilter) (model.RegionList, error) {
	q := url.Values{}
	if f.Kind != "" {
		q.Set("kind", f.Kind)
	}
	if f.Q != "" {
		q.Set("q", f.Q)
	}
	if f.Page > 0 {
		q.Set("page", strconv.Itoa(f.Page))
	}
	if f.PageSize > 0 {
		q.Set("pageSize", strconv.Itoa(clampPageSize(f.PageSize)))
	}
	var out model.RegionList
	err := r.get(ctx, "/regions", q, &out)
	return out, err
}

func (r *remoteCatalog) Region(ctx context.Context, id string) (model.Region, error) {
	var out model.Region
	err := r.get(ctx, "/regions/"+url.PathEscape(id), nil, &out)
	return out, err
}

func (r *remoteCatalog) RegionSpecies(ctx context.Context, id string, f model.SpeciesFilter) (model.SpeciesList, error) {
	q := url.Values{}
	if f.Presence != "" {
		q.Set("presence", f.Presence)
	}
	if f.IncludeDomestic {
		q.Set("includeDomestic", "true")
	}
	if f.Page > 0 {
		q.Set("page", strconv.Itoa(f.Page))
	}
	if f.PageSize > 0 {
		q.Set("pageSize", strconv.Itoa(clampPageSize(f.PageSize)))
	}
	var out model.SpeciesList
	err := r.get(ctx, "/regions/"+url.PathEscape(id)+"/species", q, &out)
	return out, err
}

func (r *remoteCatalog) SpeciesRegions(ctx context.Context, id string, f model.RegionFilter) (model.DistributionList, error) {
	q := url.Values{}
	if f.Page > 0 {
		q.Set("page", strconv.Itoa(f.Page))
	}
	if f.PageSize > 0 {
		q.Set("pageSize", strconv.Itoa(clampPageSize(f.PageSize)))
	}
	var out model.DistributionList
	err := r.get(ctx, "/species/"+url.PathEscape(id)+"/regions", q, &out)
	return out, err
}

func (r *remoteCatalog) ReportedStatus(ctx context.Context, id string) (model.SpeciesReportedStatus, error) {
	var out model.SpeciesReportedStatus
	err := r.get(ctx, "/species/"+url.PathEscape(id)+"/reported-status", nil, &out)
	return out, err
}

func (r *remoteCatalog) SpeciesEvidence(ctx context.Context, id string, f model.EvidenceFilter) (model.EvidenceList, error) {
	q := url.Values{}
	if f.Predicate != "" {
		q.Set("predicate", f.Predicate)
	}
	if f.Page > 0 {
		q.Set("page", strconv.Itoa(f.Page))
	}
	if f.PageSize > 0 {
		q.Set("pageSize", strconv.Itoa(clampPageSize(f.PageSize)))
	}
	var out model.EvidenceList
	err := r.get(ctx, "/species/"+url.PathEscape(id)+"/evidence", q, &out)
	return out, err
}

func (r *remoteCatalog) Stats(ctx context.Context) (model.Statistics, error) {
	var out model.Statistics
	err := r.get(ctx, "/stats", nil, &out)
	return out, err
}
