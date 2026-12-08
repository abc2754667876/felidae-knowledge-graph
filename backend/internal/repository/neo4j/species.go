package neo4jrepo

import (
	"context"
	"fmt"
	"github.com/neo4j/neo4j-go-driver/v6/neo4j"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
)

func speciesConditions(f model.SpeciesFilter) string {
	conditions := `WITH n, path, statements WHERE true `
	if !f.IncludeDomestic {
		conditions += ` AND any(s IN statements WHERE s.predicate = 'isDomestic' AND s.valueBoolean = false) `
	}
	if f.Q != "" {
		conditions += ` AND any(s IN statements WHERE s.predicate IN ['scientificName','nameEn','displayNameZh','alias'] AND toLower(s.valueString) CONTAINS toLower($q)) `
	}
	if f.GenusID != "" {
		conditions += ` AND any(t IN nodes(path) WHERE t.rank = 'genus' AND t.id = $genusId) `
	}
	if f.SubfamilyID != "" {
		conditions += ` AND any(t IN nodes(path) WHERE t.rank = 'subfamily' AND t.id = $subfamilyId) `
	}
	if f.ReportedStatus != "" {
		conditions += ` AND any(s IN statements WHERE s.predicate = 'reportedConservationStatus' AND split(s.rawValue,' ')[0] = $reportedStatus) `
	}
	if f.RegionID != "" {
		conditions += ` AND n.id IN $regionSpecies `
	}
	return conditions
}

const publicRegionQuery = `MATCH (region:Entity:Region {id: $regionId})
 WHERE EXISTS { MATCH (region)<-[:SUBJECT]-(rs:Statement)-[:SUPPORTED_BY]->(rr:SourceRecord)-[:IN_RELEASE]->(rl:DatasetRelease)
 WHERE rs.predicate IN ['nameEn','displayNameZh'] AND rs.isSelected = true AND rs.reviewStatus = 'accepted'
 AND rr.rightsStatus = 'approved' AND rl.rightsStatus = 'approved' }
 WITH region
 MATCH (n:Species)-[dist:REPORTED_IN]->(region)
 WHERE dist.taxonomyVersion = $version AND ($presence = 'all' OR dist.presenceQualifier = $presence)
 UNWIND dist.statementIds AS statementId
 MATCH (st:Entity:Statement {id: statementId})-[:SUBJECT]->(n), (st)-[:OBJECT]->(region)
 MATCH (st)-[:SUPPORTED_BY]->(rec:SourceRecord)-[:IN_RELEASE]->(release:DatasetRelease)
 WHERE st.predicate = 'REPORTED_IN' AND ` + approvedStatement + `
 RETURN collect(DISTINCT n.id) AS ids`

func (c *Client) ListSpecies(ctx context.Context, f model.SpeciesFilter) (model.SpeciesList, error) {
	params := baseParams()
	for k, v := range map[string]any{"q": f.Q, "genusId": f.GenusID, "subfamilyId": f.SubfamilyID, "regionId": f.RegionID, "reportedStatus": f.ReportedStatus, "presence": f.Presence, "includeDomestic": f.IncludeDomestic, "skip": int64(f.Page-1) * int64(f.PageSize), "limit": f.PageSize} {
		params[k] = v
	}
	// Client input never enters Cypher: mapOrder selects server literals.
	if f.Sort != "scientificName" && f.Sort != "nameEn" {
		return model.SpeciesList{}, fmt.Errorf("unsupported sort")
	}
	base := candidate("Species") + speciesConditions(f)
	return readTransaction(c, ctx, func(tx neo4j.ManagedTransaction) (model.SpeciesList, error) {
		result := model.SpeciesList{Items: []model.Species{}, Page: model.Page{Number: f.Page, Size: f.PageSize}}
		if err := classification(ctx, tx, params); err != nil {
			return result, err
		}
		if f.RegionID != "" {
			rows, err := queryRows(ctx, tx, publicRegionQuery, params)
			if err != nil {
				return result, err
			}
			if len(rows) != 1 {
				return result, fmt.Errorf("invalid region result")
			}
			params["regionSpecies"], _ = rows[0].Get("ids")
		}

		rows, err := queryRows(ctx, tx, base+` RETURN count(n) AS total`, params)
		if err != nil {
			return result, err
		}
		if len(rows) != 1 {
			return result, fmt.Errorf("unexpected species count")
		}
		total, _ := rows[0].Get("total")
		result.Page.Total, _ = total.(int64)
		pageRows, err := queryRows(ctx, tx, base+` RETURN {`+speciesMap+`} AS item ORDER BY `+mapOrder(f.Sort)+` SKIP $skip LIMIT $limit`, params)
		if err != nil {
			return result, err
		}
		items := make([]any, 0, len(pageRows))
		for _, row := range pageRows {
			item, _ := row.Get("item")
			items = append(items, item)
		}
		for _, value := range items {
			m, ok := value.(map[string]any)
			if !ok {
				return result, fmt.Errorf("invalid species item")
			}
			item := model.Species{Taxon: model.Taxon{ID: mapString(m, "id"), Rank: "species", ScientificName: mapString(m, "scientificName")}}
			if s, ok := m["nameZh"].(string); ok {
				item.NameZh = &s
			}
			if s, ok := m["nameEn"].(string); ok {
				item.NameEn = &s
			}
			if b, ok := m["isDomestic"].(bool); ok {
				item.IsDomestic = &b
			}
			if b, ok := m["isExtinct"].(bool); ok {
				item.IsExtinct = &b
			}
			result.Items = append(result.Items, item)
		}
		return result, nil
	})
}

const speciesMap = `id: n.id, scientificName: n.scientificName,
 nameZh: head([s IN statements WHERE s.predicate = 'displayNameZh' | s.valueString]),
 nameEn: head([s IN statements WHERE s.predicate = 'nameEn' | s.valueString]),
 isDomestic: head([s IN statements WHERE s.predicate = 'isDomestic' | s.valueBoolean]),
 isExtinct: head([s IN statements WHERE s.predicate = 'isExtinct' | s.valueBoolean])`

func mapOrder(sort string) string {
	if sort == "nameEn" {
		return "item.nameEn, item.id"
	}
	return "item.scientificName, item.id"
}
func mapString(m map[string]any, k string) string { v, _ := m[k].(string); return v }
