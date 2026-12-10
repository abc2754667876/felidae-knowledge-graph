package neo4jrepo

import (
	"context"
	"fmt"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
	"github.com/neo4j/neo4j-go-driver/v6/neo4j"
)

// Member lists are counted and paginated in Neo4j. All filters use the same
// approved classification and field evidence as the public species catalog.
func (c *Client) TaxonSpecies(ctx context.Context, id string, f model.SidebarFilter) ([]string, model.Page, error) {
	type result struct {
		rows []string
		page model.Page
	}
	value, err := readTransaction(c, ctx, func(tx neo4j.ManagedTransaction) (result, error) {
		out := result{rows: []string{}, page: model.Page{Number: f.Page, Size: f.PageSize}}
		p := baseParams()
		p["taxonId"], p["regionId"], p["presence"] = id, f.RegionID, f.Presence
		p["skip"], p["limit"] = int64(f.Page-1)*int64(f.PageSize), f.PageSize
		if err := classification(ctx, tx, p); err != nil {
			return out, err
		}
		if f.RegionID != "" {
			rows, err := queryRows(ctx, tx, publicRegionQuery, p)
			if err != nil {
				return out, err
			}
			if len(rows) != 1 {
				return out, fmt.Errorf("invalid member region result")
			}
			p["regionSpecies"], _ = rows[0].Get("ids")
		}
		base := candidate("Species") + speciesConditions(f.SpeciesFilter) + ` AND any(t IN nodes(path) WHERE t.id=$taxonId AND t.rank IN ['family','subfamily','genus']) `
		rows, err := queryRows(ctx, tx, base+` RETURN count(DISTINCT n) AS total`, p)
		if err != nil {
			return out, err
		}
		if len(rows) != 1 {
			return out, fmt.Errorf("invalid member count")
		}
		total, _ := rows[0].Get("total")
		out.page.Total, _ = total.(int64)
		rows, err = queryRows(ctx, tx, base+` RETURN DISTINCT n.id AS id,n.scientificName AS scientificName ORDER BY scientificName,id SKIP $skip LIMIT $limit`, p)
		if err != nil {
			return out, err
		}
		for _, r := range rows {
			out.rows = append(out.rows, str(r, "id"))
		}
		return out, nil
	})
	return value.rows, value.page, err
}

// Traverse the small explicit REPORTED_IN edges first, then resolve their
// statement IDs. Never scan unrelated occurrence or assessment statements.
const sidebarDistributions = `MATCH (n:Species)-[dist:REPORTED_IN]->(target:Region)
 WHERE n.id IN $memberIDs AND dist.taxonomyVersion=$version
 AND dist.presenceQualifier IN ['reported','uncertain']
 AND ($presence='all' OR dist.presenceQualifier=$presence)
 AND any(region IN $regions WHERE region.id=target.id AND ($kind='' OR region.kind=$kind))
 WITH n,dist,target
 UNWIND dist.statementIds AS statementId
 MATCH (st:Entity:Statement {id:statementId})-[:SUBJECT]->(n), (st)-[:OBJECT]->(target)
 MATCH (st)-[:SUPPORTED_BY]->(rec:SourceRecord)-[:IN_RELEASE]->(release:DatasetRelease)
 WHERE st.predicate='REPORTED_IN' AND ` + approvedStatement + `
 WITH DISTINCT n.id AS speciesId,dist.presenceQualifier AS presenceQualifier,
 head([region IN $regions WHERE region.id=target.id]) AS region `

func sidebarRegionParams(ctx context.Context, tx neo4j.ManagedTransaction, p map[string]any, ids []string) error {
	if err := classification(ctx, tx, p); err != nil {
		return err
	}
	// Revalidate complete public paths within the same read transaction.
	p["requestedMembers"] = ids
	rows, err := queryRows(ctx, tx, candidate("Species")+`WITH n WHERE n.id IN $requestedMembers RETURN collect(DISTINCT n.id) AS ids`, p)
	if err != nil {
		return err
	}
	if len(rows) != 1 {
		return fmt.Errorf("invalid sidebar members")
	}
	p["memberIDs"], _ = rows[0].Get("ids")
	return regionParams(ctx, tx, p)
}
func (c *Client) SidebarDistributions(ctx context.Context, ids []string) ([]model.SidebarDistribution, error) {
	return readTransaction(c, ctx, func(tx neo4j.ManagedTransaction) ([]model.SidebarDistribution, error) {
		out := []model.SidebarDistribution{}
		p := baseParams()
		p["presence"], p["kind"] = "all", ""
		if err := sidebarRegionParams(ctx, tx, p, ids); err != nil {
			return out, err
		}
		rows, err := queryRows(ctx, tx, sidebarDistributions+`RETURN speciesId,presenceQualifier,region ORDER BY region.nameEn,region.id,speciesId,presenceQualifier`, p)
		if err != nil {
			return out, err
		}
		for _, r := range rows {
			v, _ := r.Get("region")
			m, ok := v.(map[string]any)
			if !ok {
				return out, fmt.Errorf("invalid sidebar region")
			}
			out = append(out, model.SidebarDistribution{SpeciesID: str(r, "speciesId"), Presence: str(r, "presenceQualifier"), Region: decodeRegion(m)})
		}
		return out, nil
	})
}
func (c *Client) TaxonRegions(ctx context.Context, ids []string, f model.SidebarFilter) (model.TaxonRegionList, error) {
	return readTransaction(c, ctx, func(tx neo4j.ManagedTransaction) (model.TaxonRegionList, error) {
		out := model.TaxonRegionList{Items: []model.TaxonRegion{}, Page: model.Page{Number: f.Page, Size: f.PageSize}}
		p := baseParams()
		p["presence"], p["kind"] = f.Presence, f.Kind
		p["skip"], p["limit"] = int64(f.Page-1)*int64(f.PageSize), f.PageSize
		if err := sidebarRegionParams(ctx, tx, p, ids); err != nil {
			return out, err
		}
		rows, err := queryRows(ctx, tx, sidebarDistributions+`RETURN count(DISTINCT region.id) AS total`, p)
		if err != nil {
			return out, err
		}
		if len(rows) != 1 {
			return out, fmt.Errorf("invalid taxon region count")
		}
		v, _ := rows[0].Get("total")
		out.Page.Total, _ = v.(int64)
		rows, err = queryRows(ctx, tx, sidebarDistributions+`WITH region,count(DISTINCT speciesId) AS speciesCount,
 count(DISTINCT CASE WHEN presenceQualifier='reported' THEN speciesId END) AS reportedSpeciesCount,
 count(DISTINCT CASE WHEN presenceQualifier='uncertain' THEN speciesId END) AS uncertainSpeciesCount
 RETURN region,speciesCount,reportedSpeciesCount,uncertainSpeciesCount ORDER BY region.nameEn,region.id SKIP $skip LIMIT $limit`, p)
		if err != nil {
			return out, err
		}
		for _, r := range rows {
			v, _ := r.Get("region")
			m, ok := v.(map[string]any)
			if !ok {
				return out, fmt.Errorf("invalid taxon region")
			}
			item := model.TaxonRegion{Region: decodeRegion(m)}
			for k, ptr := range map[string]*int64{"speciesCount": &item.SpeciesCount, "reportedSpeciesCount": &item.ReportedSpeciesCount, "uncertainSpeciesCount": &item.UncertainSpeciesCount} {
				v, _ := r.Get(k)
				*ptr, _ = v.(int64)
			}
			out.Items = append(out.Items, item)
		}
		return out, nil
	})
}
