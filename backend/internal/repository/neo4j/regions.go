package neo4jrepo

import (
	"context"
	"fmt"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/service"
	"github.com/neo4j/neo4j-go-driver/v6/neo4j"
)

// Region translations have independent approved editorial evidence. English
// names and codes are public only with approved MDD distribution evidence.
const regionNamesQuery = `MATCH (st:Statement)
 WHERE st.predicate IN ['displayNameZh','nameEn'] AND st.isSelected = true AND st.reviewStatus = 'accepted'
 WITH st
 MATCH (st)-[:SUBJECT]->(region:Region)
 MATCH (st)-[:SUPPORTED_BY]->(rec:SourceRecord)-[:IN_RELEASE]->(release:DatasetRelease)
 WHERE ` + approvedStatement + `
 RETURN region.id AS id, collect(DISTINCT {predicate:st.predicate,valueString:st.valueString}) AS names`

const regionDistributionIDsQuery = `MATCH (st:Statement {predicate:'REPORTED_IN',taxonomyVersion:$version})
 WITH st
 MATCH (st)-[:OBJECT]->(region:Region)
 MATCH (st)-[:SUPPORTED_BY]->(rec:SourceRecord)-[:IN_RELEASE]->(release:DatasetRelease)
 WHERE ` + approvedStatement + `
 RETURN collect(DISTINCT region.id) AS ids`

const publicRegionsQuery = `MATCH (region:Entity:Region)
 WHERE region.kind IN ['country','continent']
 WITH region, coalesce(head([item IN $regionNames WHERE item.id=region.id | item.names]),[]) AS names,
 region.id IN $regionDistributionIDs AS publicDistribution
 WHERE size(names) > 0 OR publicDistribution
 RETURN region.id AS id, region.kind AS kind,
 head([s IN names WHERE s.predicate = 'displayNameZh' | s.valueString]) AS nameZh,
 CASE WHEN publicDistribution THEN region.name ELSE head([s IN names WHERE s.predicate = 'nameEn' | s.valueString]) END AS nameEn,
 CASE WHEN publicDistribution THEN region.iso2 ELSE null END AS iso2,
 CASE WHEN publicDistribution THEN region.codeSystem ELSE null END AS codeSystem`

func regionParams(ctx context.Context, tx neo4j.ManagedTransaction, params map[string]any) error {

	nameRows, err := queryRows(ctx, tx, regionNamesQuery, params)
	if err != nil {
		return err
	}
	names := make([]any, 0, len(nameRows))
	for _, row := range nameRows {
		id, _ := row.Get("id")
		values, _ := row.Get("names")
		names = append(names, map[string]any{"id": id, "names": values})
	}
	params["regionNames"] = names
	idRows, err := queryRows(ctx, tx, regionDistributionIDsQuery, params)
	if err != nil {
		return err
	}
	if len(idRows) != 1 {
		return fmt.Errorf("invalid region distribution IDs")
	}
	params["regionDistributionIDs"], _ = idRows[0].Get("ids")
	rows, err := queryRows(ctx, tx, publicRegionsQuery, params)
	if err != nil {
		return err
	}
	regions := make([]any, 0, len(rows))
	for _, row := range rows {
		m := map[string]any{}
		for _, k := range []string{"id", "kind", "nameZh", "nameEn", "iso2", "codeSystem"} {
			m[k], _ = row.Get(k)
		}
		regions = append(regions, m)
	}
	params["regions"] = regions
	return nil
}

const regionCandidates = `UNWIND $regions AS region
 WITH region WHERE ($id = '' OR region.id = $id) AND ($kind = '' OR region.kind = $kind)
 AND ($q = '' OR any(v IN [region.nameZh,region.nameEn,region.iso2] WHERE toLower(v) CONTAINS toLower($q))) `
const regionOrder = `region.nameEn, region.id`

func (c *Client) ListRegions(ctx context.Context, f model.RegionFilter) (model.RegionList, error) {
	return readTransaction(c, ctx, func(tx neo4j.ManagedTransaction) (model.RegionList, error) {
		result := model.RegionList{Items: []model.Region{}, Page: model.Page{Number: f.Page, Size: f.PageSize}}
		params := baseParams()
		params["id"], params["kind"], params["q"] = f.ID, f.Kind, f.Q
		params["skip"], params["limit"] = int64(f.Page-1)*int64(f.PageSize), f.PageSize
		if err := regionParams(ctx, tx, params); err != nil {
			return result, err
		}
		rows, err := queryRows(ctx, tx, regionCandidates+`RETURN count(region) AS total`, params)
		if err != nil {
			return result, err
		}
		if len(rows) != 1 {
			return result, fmt.Errorf("invalid region count")
		}
		total, _ := rows[0].Get("total")
		result.Page.Total, _ = total.(int64)
		rows, err = queryRows(ctx, tx, regionCandidates+`RETURN region ORDER BY `+regionOrder+` SKIP $skip LIMIT $limit`, params)
		if err != nil {
			return result, err
		}
		for _, r := range rows {
			v, _ := r.Get("region")
			m, ok := v.(map[string]any)
			if !ok {
				return result, fmt.Errorf("invalid region")
			}
			result.Items = append(result.Items, decodeRegion(m))
		}
		return result, nil
	})
}
func mapOptionalString(m map[string]any, k string) *string {
	if v, ok := m[k].(string); ok && v != "" {
		return &v
	}
	return nil
}
func decodeRegion(m map[string]any) model.Region {
	return model.Region{ID: mapString(m, "id"), Kind: mapString(m, "kind"), NameZh: mapOptionalString(m, "nameZh"), NameEn: mapOptionalString(m, "nameEn"), ISO2: mapOptionalString(m, "iso2"), CodeSystem: mapOptionalString(m, "codeSystem")}
}

const distributionEdgesQuery = `MATCH (n:Species {id:$speciesId})-[dist:REPORTED_IN]->(target:Region)
 WHERE dist.taxonomyVersion = $version AND dist.presenceQualifier IN ['reported','uncertain']
 AND any(region IN $regions WHERE region.id = target.id)
 RETURN {targetId:target.id,presenceQualifier:dist.presenceQualifier,statementIds:dist.statementIds} AS edge`

const speciesDistributions = `UNWIND $distributionEdges AS edge
 UNWIND edge.statementIds AS statementId
 MATCH (st:Entity:Statement {id:statementId})
 WITH edge, st
 MATCH (st)-[:SUBJECT]->(n:Species {id:$speciesId}), (st)-[:OBJECT]->(target:Region)
 MATCH (st)-[:SUPPORTED_BY]->(rec:SourceRecord)-[:IN_RELEASE]->(release:DatasetRelease)
 WHERE target.id = edge.targetId AND st.predicate = 'REPORTED_IN' AND ` + approvedStatement + `
 OPTIONAL MATCH (release)-[:FROM_SOURCE]->(source:Source)
 WITH target, edge, st, rec, release, source ORDER BY st.id, rec.id, release.id, source.id
 WITH target, edge.presenceQualifier AS presenceQualifier,
 collect(DISTINCT {statementId:st.id,sourceRecordId:rec.id,releaseId:release.id,sourceId:source.id,
 sourceName:source.name,sourceUrl:source.homepage,citation:coalesce(rec.citation,release.citation,source.citation),license:coalesce(rec.license,release.license)}) AS evidence
 WITH head([region IN $regions WHERE region.id=target.id]) AS region,presenceQualifier,evidence `

func (c *Client) SpeciesRegions(ctx context.Context, id string, f model.RegionFilter) (model.DistributionList, error) {
	return readTransaction(c, ctx, func(tx neo4j.ManagedTransaction) (model.DistributionList, error) {
		result := model.DistributionList{Items: []model.Distribution{}, Page: model.Page{Number: f.Page, Size: f.PageSize}}
		params := baseParams()
		params["speciesId"] = id
		params["skip"] = int64(f.Page-1) * int64(f.PageSize)
		params["limit"] = f.PageSize
		if err := classification(ctx, tx, params); err != nil {
			return result, err
		}
		rows, err := queryRows(ctx, tx, candidate("Species")+`WITH n WHERE n.id=$speciesId RETURN n.id AS id`, params)
		if err != nil {
			return result, err
		}
		if len(rows) == 0 {
			return result, service.ErrNotFound
		}
		if err := regionParams(ctx, tx, params); err != nil {
			return result, err
		}

		edgeRows, err := queryRows(ctx, tx, distributionEdgesQuery, params)
		if err != nil {
			return result, err
		}
		edges := make([]any, 0, len(edgeRows))
		for _, row := range edgeRows {
			edge, _ := row.Get("edge")
			edges = append(edges, edge)
		}
		params["distributionEdges"] = edges
		rows, err = queryRows(ctx, tx, speciesDistributions+`RETURN count(*) AS total`, params)
		if err != nil {
			return result, err
		}
		if len(rows) != 1 {
			return result, fmt.Errorf("invalid distribution count")
		}
		total, _ := rows[0].Get("total")
		result.Page.Total, _ = total.(int64)
		rows, err = queryRows(ctx, tx, speciesDistributions+`RETURN region,presenceQualifier,evidence ORDER BY `+regionOrder+`, presenceQualifier SKIP $skip LIMIT $limit`, params)
		if err != nil {
			return result, err
		}
		for _, row := range rows {
			v, _ := row.Get("region")
			m, ok := v.(map[string]any)
			if !ok {
				return result, fmt.Errorf("invalid distribution region")
			}
			item := model.Distribution{Region: decodeRegion(m), PresenceQualifier: str(row, "presenceQualifier"), Evidence: []model.DistributionEvidence{}}
			v, _ = row.Get("evidence")
			evidence, ok := v.([]any)
			if !ok {
				return result, fmt.Errorf("invalid distribution evidence")
			}
			for _, e := range evidence {
				m, ok := e.(map[string]any)
				if !ok {
					return result, fmt.Errorf("invalid evidence")
				}
				item.Evidence = append(item.Evidence, model.DistributionEvidence{StatementID: mapString(m, "statementId"), SourceRecordID: mapString(m, "sourceRecordId"), ReleaseID: mapString(m, "releaseId"), SourceID: mapString(m, "sourceId"), SourceName: mapOptionalString(m, "sourceName"), SourceURL: mapOptionalString(m, "sourceUrl"), Citation: mapOptionalString(m, "citation"), License: mapOptionalString(m, "license")})
			}
			result.Items = append(result.Items, item)
		}
		return result, nil
	})
}
