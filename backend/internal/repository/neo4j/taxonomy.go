package neo4jrepo

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/service"
	"github.com/neo4j/neo4j-go-driver/v6/neo4j"
)

// A public fact requires both release-level and record-level approval.
// Editorial translations have their own approved release and no MDD version.
const approvedStatement = `st.isSelected = true AND st.reviewStatus = 'accepted'
 AND rec.rightsStatus = 'approved' AND release.rightsStatus = 'approved'
 AND (st.taxonomyVersion = $version OR (st.predicate = 'displayNameZh' AND st.isEditorial = true))`

func publicStatements(node string) string {
	return `head([fact IN $publicFacts WHERE fact.id = ` + node + `.id | fact.statements])`
}

const publicFactsQuery = `MATCH (st:Statement)
 WHERE st.reviewStatus = 'accepted' AND st.isSelected = true
 AND st.predicate IN ['scientificName','nameEn','displayNameZh','alias','isDomestic','isExtinct','authority','authorityYear','typeLocality','taxonomyFlagged','reportedConservationStatus','taxonomyNotes','subspeciesRaw','typeLocalityPoint']
 WITH st
 MATCH (st)-[:SUBJECT]->(taxon:Taxon) WHERE taxon.id IN $publicTaxa
 WITH st, taxon
 MATCH (st)-[:SUPPORTED_BY]->(rec:SourceRecord)-[:IN_RELEASE]->(release:DatasetRelease)
 WHERE ` + approvedStatement + `
 OPTIONAL MATCH (st)-[:OBJECT]->(status:ConservationStatus)
 WHERE st.predicate='reportedConservationStatus' AND status.code IN ['EX','EW','CR','EN','VU','NT','LC','DD','NE']
 OPTIONAL MATCH (release)-[:FROM_SOURCE]->(source:Source)
 WITH taxon,st,rec,release,status,source ORDER BY st.id,rec.id,release.id,source.id
 RETURN taxon.id AS id, collect(DISTINCT {predicate:st.predicate, valueString:st.valueString,
 code:CASE WHEN source IS NOT NULL THEN status.code ELSE null END,qualifiers:st.qualifiersJson,
 taxonNameAtSource:st.taxonNameAtSource,sourceVersion:release.version,
 valueBoolean:st.valueBoolean, rawValue: CASE WHEN st.predicate = 'reportedConservationStatus' THEN st.rawValue ELSE null END}) AS statements`

// Resolve the small public classification projection once per query. Starting
// edge evidence lookups at Statement.id avoids scanning observation statements
// attached to the same species. Only then traverse the bounded public paths.
const publicTaxaQuery = `MATCH (st:Statement {predicate: 'scientificName', taxonomyVersion: $version})-[:SUBJECT]->(taxon:Taxon)
 MATCH (st)-[:SUPPORTED_BY]->(rec:SourceRecord)-[:IN_RELEASE]->(release:DatasetRelease)
 WHERE ` + approvedStatement + ` AND taxon.taxonomyVersion = $version AND st.valueString = taxon.scientificName
 RETURN collect(DISTINCT taxon.id) AS ids`

const publicEdgesQuery = `MATCH (child:Taxon)-[edge:CHILD_OF]->(parent:Taxon)
 WHERE edge.taxonomyVersion = $version AND child.taxonomyVersion = $version AND parent.taxonomyVersion = $version
 UNWIND edge.statementIds AS statementId
 MATCH (st:Entity:Statement {id: statementId})-[:SUBJECT]->(child), (st)-[:OBJECT]->(parent)
 MATCH (st)-[:SUPPORTED_BY]->(rec:SourceRecord)-[:IN_RELEASE]->(release:DatasetRelease)
 WHERE st.predicate = 'CHILD_OF' AND ` + approvedStatement + `
 RETURN collect(DISTINCT elementId(edge)) AS ids`

// Small separate statements keep Neo4j's planner work bounded as well as the
// traversal. Every statement runs in the same read transaction and deadline.
func classification(ctx context.Context, tx neo4j.ManagedTransaction, params map[string]any) error {
	for _, q := range []struct{ query, key string }{{publicTaxaQuery, "publicTaxa"}, {publicEdgesQuery, "publicEdges"}} {
		rows, err := queryRows(ctx, tx, q.query, params)
		if err != nil {
			return err
		}
		if len(rows) != 1 {
			return fmt.Errorf("invalid classification result")
		}
		params[q.key], _ = rows[0].Get("ids")
	}
	rows, err := queryRows(ctx, tx, publicFactsQuery, params)
	if err != nil {
		return err
	}
	facts := make([]any, 0, len(rows))
	for _, row := range rows {
		id, _ := row.Get("id")
		statements, _ := row.Get("statements")
		facts = append(facts, map[string]any{"id": id, "statements": statements})
	}
	params["publicFacts"] = facts

	return nil
}

func candidate(label string) string {
	return `MATCH path=(n:` + label + `)-[:CHILD_OF*0..3]->(root:Entity:Family {id: $rootId, taxonomyVersion: $version})
 WHERE all(t IN nodes(path) WHERE t.taxonomyVersion = $version AND t.id IN $publicTaxa AND t.rank IN ['family','subfamily','genus','species'])
 AND all(edge IN relationships(path) WHERE edge.taxonomyVersion = $version AND elementId(edge) IN $publicEdges)
 WITH n, path, ` + publicStatements("n") + ` AS statements
 `
}

const projection = `n.id AS id, n.rank AS rank, n.scientificName AS scientificName,
 head([s IN statements WHERE s.predicate = 'displayNameZh' | s.valueString]) AS nameZh,
 head([s IN statements WHERE s.predicate = 'nameEn' | s.valueString]) AS nameEn,
 head([s IN statements WHERE s.predicate = 'isDomestic' | s.valueBoolean]) AS isDomestic,
 head([s IN statements WHERE s.predicate = 'isExtinct' | s.valueBoolean]) AS isExtinct,
 head([s IN statements WHERE s.predicate = 'authority' | s.valueString]) AS authority,
 head([s IN statements WHERE s.predicate = 'authorityYear' | s.valueString]) AS authorityYear,
 head([s IN statements WHERE s.predicate = 'typeLocality' | s.valueString]) AS typeLocality,
 head([s IN statements WHERE s.predicate = 'taxonomyFlagged' | s.valueBoolean]) AS taxonomyFlagged,
 [s IN statements WHERE s.predicate = 'alias' | s.valueString] AS aliases,
 head([s IN statements WHERE s.predicate = 'taxonomyNotes' | s.valueString]) AS taxonomyNotes,
 head([s IN statements WHERE s.predicate = 'subspeciesRaw' | s.valueString]) AS subspeciesRaw,
 head([s IN statements WHERE s.predicate = 'typeLocalityPoint' | s.valueString]) AS typeLocalityPoint,
 head([s IN statements WHERE s.predicate = 'reportedConservationStatus' AND s.code IS NOT NULL]) AS reportedStatus`

func (c *Client) Taxa(ctx context.Context) ([]model.TaxonRecord, error) {
	return readTransaction(c, ctx, func(tx neo4j.ManagedTransaction) ([]model.TaxonRecord, error) {
		params := baseParams()
		if err := classification(ctx, tx, params); err != nil {
			return nil, err
		}
		rows, err := queryRows(ctx, tx, candidate("Taxon")+`RETURN `+projection+`, nodes(path)[1].id AS parentId ORDER BY scientificName, id`, params)
		if err != nil {
			return nil, err
		}
		result := make([]model.TaxonRecord, 0, len(rows))
		for _, r := range rows {
			result = append(result, decodeTaxon(r))
		}
		return result, nil
	})
}

func baseParams() map[string]any {
	return map[string]any{"version": model.TaxonomyVersion, "rootId": "mdd:2.5:family:Felidae"}
}

func queryRows(ctx context.Context, tx neo4j.ManagedTransaction, cypher string, params map[string]any) ([]*neo4j.Record, error) {
	result, err := tx.Run(ctx, cypher, params)
	if err != nil {
		return nil, err
	}
	return result.Collect(ctx)
}

func readTransaction[T any](c *Client, ctx context.Context, work func(neo4j.ManagedTransaction) (T, error)) (T, error) {
	session := c.Driver.NewSession(ctx, neo4j.SessionConfig{DatabaseName: c.Database, AccessMode: neo4j.AccessModeRead})
	defer session.Close(ctx)
	result, err := neo4j.ExecuteRead(ctx, session, work, neo4j.WithTxTimeout(5*time.Second))
	if err != nil {
		var dbErr *neo4j.Neo4jError
		serverUnavailable := errors.As(err, &dbErr) && (strings.Contains(dbErr.Code, "TransactionTimedOut") || strings.HasSuffix(dbErr.Code, ".DatabaseUnavailable"))
		if serverUnavailable || neo4j.IsConnectivityError(err) || neo4j.IsRetryable(err) || errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled) || ctx.Err() != nil {
			return result, fmt.Errorf("%w: %v", service.ErrDatabaseUnavailable, err)
		}
		return result, fmt.Errorf("query catalog: %w", err)
	}
	return result, nil
}

func str(r *neo4j.Record, k string) string { v, _ := r.Get(k); s, _ := v.(string); return s }
func optionalString(r *neo4j.Record, k string) *string {
	v, _ := r.Get(k)
	if s, ok := v.(string); ok {
		return &s
	}
	return nil
}
func optionalBool(r *neo4j.Record, k string) *bool {
	v, _ := r.Get(k)
	if b, ok := v.(bool); ok {
		return &b
	}
	return nil
}
func decodeTaxon(r *neo4j.Record) model.TaxonRecord {
	row := model.TaxonRecord{SpeciesDetail: model.SpeciesDetail{
		Species:         model.Species{Taxon: model.Taxon{ID: str(r, "id"), Rank: str(r, "rank"), ScientificName: str(r, "scientificName"), NameZh: optionalString(r, "nameZh"), NameEn: optionalString(r, "nameEn")}, IsDomestic: optionalBool(r, "isDomestic"), IsExtinct: optionalBool(r, "isExtinct")},
		TaxonomyVersion: model.TaxonomyVersion, Authority: optionalString(r, "authority"), AuthorityYear: optionalString(r, "authorityYear"), TypeLocality: optionalString(r, "typeLocality"), TaxonomyFlagged: optionalBool(r, "taxonomyFlagged"),
	}, ParentID: str(r, "parentId")}
	row.Aliases = []string{}
	if v, ok := r.Get("aliases"); ok {
		if values, ok := v.([]any); ok {
			seen := map[string]bool{}
			for _, value := range values {
				if alias, ok := value.(string); ok && alias != "" && !seen[alias] {
					row.Aliases = append(row.Aliases, alias)
					seen[alias] = true
				}
			}
		}
	}
	sort.Strings(row.Aliases)
	row.TaxonomyNotes = optionalString(r, "taxonomyNotes")
	row.SubspeciesRaw = optionalString(r, "subspeciesRaw")
	var point []float64
	if json.Unmarshal([]byte(str(r, "typeLocalityPoint")), &point) == nil && len(point) == 2 && point[0] >= -180 && point[0] <= 180 && point[1] >= -90 && point[1] <= 90 {
		row.TypeLocalityPoint = &model.GeoPoint{Longitude: point[0], Latitude: point[1]}
	}
	if v, ok := r.Get("reportedStatus"); ok {
		if m, ok := v.(map[string]any); ok && mapString(m, "code") != "" {
			status := &model.StatusSummary{Code: mapString(m, "code"), RawValue: mapOptionalString(m, "rawValue"), TaxonNameAtSource: mapOptionalString(m, "taxonNameAtSource"), SourceVersion: mapOptionalString(m, "sourceVersion")}
			var q struct {
				AsName         *string `json:"asName"`
				SourceSnapshot *string `json:"sourceSnapshot"`
			}
			if json.Unmarshal([]byte(mapString(m, "qualifiers")), &q) == nil {
				status.AsName = q.AsName
				status.SourceSnapshot = q.SourceSnapshot
			}
			if status.AsName != nil && *status.AsName == "" {
				status.AsName = nil
			}
			if status.SourceSnapshot != nil && *status.SourceSnapshot == "" {
				status.SourceSnapshot = nil
			}
			row.ReportedStatus = status
		}
	}
	return row
}
