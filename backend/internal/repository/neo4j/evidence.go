package neo4jrepo

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/model"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/service"
	"github.com/neo4j/neo4j-go-driver/v6/neo4j"
)

// Enumerate public predicates before traversing subjects so that restricted
// observation/assessment statements are not expanded. Targets require their own
// public projection checks, not merely an approved supporting record.
const evidenceSeeds = `MATCH (st:Statement)
 WHERE st.predicate IN $predicates AND ($predicate = '' OR st.predicate = $predicate)
 AND st.isSelected = true AND st.reviewStatus = 'accepted'
 AND (st.taxonomyVersion=$version OR (st.predicate='displayNameZh' AND st.isEditorial=true))
 RETURN collect(st.id) AS ids`

const evidenceCandidates = `UNWIND $evidenceIDs AS statementId
 MATCH (st:Entity:Statement {id:statementId})
 WITH st
 MATCH (st)-[:SUBJECT]->(subject:Entity)
 WHERE ($speciesId = '' OR subject.id = $speciesId)
 AND (subject.id IN $visibleTaxa OR any(r IN $regions WHERE r.id = subject.id))
 MATCH (st)-[:SUPPORTED_BY]->(rec:SourceRecord)-[:IN_RELEASE]->(release:DatasetRelease)-[:FROM_SOURCE]->(source:Source)
 WHERE ` + approvedStatement + `
 OPTIONAL MATCH (st)-[:OBJECT]->(target:Entity)
 WITH st,subject,rec,release,source,target
 WHERE
 (st.predicate IN ['scientificName','nameEn','displayNameZh','alias','isDomestic','isExtinct','authority','authorityYear','typeLocality','taxonomyFlagged','taxonomyNotes','subspeciesRaw','typeLocalityPoint'] AND target IS NULL)
 OR (st.predicate = 'reportedConservationStatus' AND subject:Species AND target:ConservationStatus
     AND target.code IN ['EX','EW','CR','EN','VU','NT','LC','DD','NE'])
 OR (st.predicate = 'CHILD_OF' AND target.id IN $visibleTaxa AND EXISTS {
     MATCH (subject)-[edge:CHILD_OF]->(target) WHERE elementId(edge) IN $publicEdges AND st.id IN edge.statementIds })
 OR (st.predicate = 'REPORTED_IN' AND subject:Species AND any(r IN $regions WHERE r.id = target.id) AND EXISTS {
     MATCH (subject)-[edge:REPORTED_IN]->(target) WHERE edge.taxonomyVersion=$version
     AND edge.presenceQualifier IN ['reported','uncertain'] AND st.id IN edge.statementIds })
 `

func evidenceParams(ctx context.Context, tx neo4j.ManagedTransaction, f model.EvidenceFilter, id string, high bool) (map[string]any, error) {
	p := baseParams()
	p["predicates"], p["predicate"], p["speciesId"] = model.PublicPredicates, f.Predicate, id
	p["skip"], p["limit"] = int64(f.Page-1)*int64(f.PageSize), f.PageSize
	if err := classification(ctx, tx, p); err != nil {
		return nil, err
	}
	rows, err := queryRows(ctx, tx, candidate("Taxon")+`RETURN collect(DISTINCT n.id) AS ids`, p)
	if err != nil {
		return nil, err
	}
	if len(rows) != 1 {
		return nil, fmt.Errorf("invalid public taxa")
	}
	p["visibleTaxa"], _ = rows[0].Get("ids")
	if id != "" {
		label, condition := "Species", ""
		if high {
			label, condition = "Taxon", " AND n.rank IN ['family','subfamily','genus']"
		}
		rows, err = queryRows(ctx, tx, candidate(label)+`WITH n WHERE n.id=$speciesId`+condition+` RETURN n.id AS id`, p)
		if err != nil {
			return nil, err
		}
		if len(rows) == 0 {
			return nil, service.ErrNotFound
		}
	}
	if err := regionParams(ctx, tx, p); err != nil {
		return nil, err
	}
	rows, err = queryRows(ctx, tx, evidenceSeeds, p)
	if err != nil {
		return nil, err
	}
	if len(rows) != 1 {
		return nil, fmt.Errorf("invalid evidence seeds")
	}
	p["evidenceIDs"], _ = rows[0].Get("ids")
	return p, nil
}
func evidenceCount(ctx context.Context, tx neo4j.ManagedTransaction, p map[string]any, expr string) (int64, error) {
	rows, err := queryRows(ctx, tx, evidenceCandidates+`RETURN count(DISTINCT `+expr+`) AS total`, p)
	if err != nil {
		return 0, err
	}
	if len(rows) != 1 {
		return 0, fmt.Errorf("invalid evidence count")
	}
	v, _ := rows[0].Get("total")
	n, ok := v.(int64)
	if !ok {
		return 0, fmt.Errorf("invalid evidence total")
	}
	return n, nil
}
func (c *Client) SpeciesEvidence(ctx context.Context, id string, f model.EvidenceFilter) (model.EvidenceList, error) {
	return c.taxonEvidence(ctx, id, f, false)
}
func (c *Client) TaxonEvidence(ctx context.Context, id string, f model.EvidenceFilter) (model.EvidenceList, error) {
	return c.taxonEvidence(ctx, id, f, true)
}
func (c *Client) taxonEvidence(ctx context.Context, id string, f model.EvidenceFilter, high bool) (model.EvidenceList, error) {
	return readTransaction(c, ctx, func(tx neo4j.ManagedTransaction) (model.EvidenceList, error) {
		result := model.EvidenceList{Items: []model.Evidence{}, Page: model.Page{Number: f.Page, Size: f.PageSize}}
		p, err := evidenceParams(ctx, tx, f, id, high)
		if err != nil {
			return result, err
		}
		result.Page.Total, err = evidenceCount(ctx, tx, p, `[st.id,rec.id,release.id,source.id]`)
		if err != nil {
			return result, err
		}
		rows, err := queryRows(ctx, tx, evidenceCandidates+`RETURN DISTINCT st.id AS statementId,rec.id AS sourceRecordId,release.id AS releaseId,source.id AS sourceId,
  source.name AS sourceName,source.homepage AS sourceUrl,coalesce(rec.citation,release.citation,source.citation) AS citation,
  coalesce(rec.license,release.license) AS license,release.version AS sourceVersion,
  st.predicate AS predicate,st.valueKind AS valueKind,st.valueString AS valueString,st.valueBoolean AS valueBoolean,
  target.id AS objectId,CASE WHEN st.predicate='reportedConservationStatus' THEN target.code ELSE null END AS reportedCode,
  CASE WHEN st.predicate='reportedConservationStatus' THEN st.rawValue ELSE null END AS rawValue,
  st.taxonNameAtSource AS taxonNameAtSource,st.qualifiersJson AS qualifiers
  ORDER BY statementId,sourceRecordId,releaseId,sourceId SKIP $skip LIMIT $limit`, p)
		if err != nil {
			return result, err
		}
		for _, r := range rows {
			e := model.Evidence{DistributionEvidence: model.DistributionEvidence{StatementID: str(r, "statementId"), SourceRecordID: str(r, "sourceRecordId"), ReleaseID: str(r, "releaseId"), SourceID: str(r, "sourceId"), SourceName: optionalString(r, "sourceName"), SourceURL: optionalString(r, "sourceUrl"), Citation: optionalString(r, "citation"), License: optionalString(r, "license")}, Predicate: str(r, "predicate"), ValueKind: str(r, "valueKind"), ValueString: optionalString(r, "valueString"), ValueBoolean: optionalBool(r, "valueBoolean"), ObjectID: optionalString(r, "objectId"), RawValue: optionalString(r, "rawValue"), TaxonNameAtSource: optionalString(r, "taxonNameAtSource"), SourceVersion: optionalString(r, "sourceVersion"), ReportedCode: optionalString(r, "reportedCode")}
			var q struct {
				AsName            *string `json:"asName"`
				SourceSnapshot    *string `json:"sourceSnapshot"`
				PresenceQualifier *string `json:"presenceQualifier"`
			}
			if raw := str(r, "qualifiers"); raw != "" {
				if err := json.Unmarshal([]byte(raw), &q); err != nil {
					return result, fmt.Errorf("invalid public qualifiers")
				}
			}
			e.AsName, e.SourceSnapshot, e.PresenceQualifier = q.AsName, q.SourceSnapshot, q.PresenceQualifier
			if e.AsName != nil && *e.AsName == "" {
				e.AsName = nil
			}
			if e.SourceSnapshot != nil && *e.SourceSnapshot == "" {
				e.SourceSnapshot = nil
			}
			if e.PresenceQualifier != nil && *e.PresenceQualifier == "" {
				e.PresenceQualifier = nil
			}
			result.Items = append(result.Items, e)
		}
		return result, nil
	})
}
func (c *Client) ListSources(ctx context.Context, f model.EvidenceFilter) (model.SourceList, error) {
	return readTransaction(c, ctx, func(tx neo4j.ManagedTransaction) (model.SourceList, error) {
		result := model.SourceList{Items: []model.Source{}, Page: model.Page{Number: f.Page, Size: f.PageSize}}
		p, err := evidenceParams(ctx, tx, f, "", false)
		if err != nil {
			return result, err
		}
		result.Page.Total, err = evidenceCount(ctx, tx, p, "source.id")
		if err != nil {
			return result, err
		}
		rows, err := queryRows(ctx, tx, evidenceCandidates+`RETURN DISTINCT source.id AS id,source.name AS name,source.homepage AS homepage,source.citation AS citation ORDER BY name,id SKIP $skip LIMIT $limit`, p)
		if err != nil {
			return result, err
		}
		for _, r := range rows {
			result.Items = append(result.Items, model.Source{ID: str(r, "id"), Name: optionalString(r, "name"), Homepage: optionalString(r, "homepage"), Citation: optionalString(r, "citation")})
		}
		return result, nil
	})
}
func (c *Client) ListReleases(ctx context.Context, f model.EvidenceFilter) (model.ReleaseList, error) {
	return readTransaction(c, ctx, func(tx neo4j.ManagedTransaction) (model.ReleaseList, error) {
		result := model.ReleaseList{Items: []model.Release{}, Page: model.Page{Number: f.Page, Size: f.PageSize}}
		p, err := evidenceParams(ctx, tx, f, "", false)
		if err != nil {
			return result, err
		}
		result.Page.Total, err = evidenceCount(ctx, tx, p, "release.id")
		if err != nil {
			return result, err
		}
		rows, err := queryRows(ctx, tx, evidenceCandidates+`RETURN DISTINCT release.id AS id,source.id AS sourceId,release.version AS version,release.license AS license,
  release.licenseUrl AS licenseUrl,coalesce(release.citation,source.citation) AS citation,toString(release.retrievedAt) AS retrievedAt
  ORDER BY id SKIP $skip LIMIT $limit`, p)
		if err != nil {
			return result, err
		}
		for _, r := range rows {
			result.Items = append(result.Items, model.Release{ID: str(r, "id"), SourceID: str(r, "sourceId"), Version: optionalString(r, "version"), License: optionalString(r, "license"), LicenseURL: optionalString(r, "licenseUrl"), Citation: optionalString(r, "citation"), RetrievedAt: optionalString(r, "retrievedAt")})
		}
		return result, nil
	})
}
