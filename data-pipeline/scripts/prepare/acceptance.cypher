// Expected: total=46, wild=45, domestic=1.
MATCH (s:Species) RETURN count(s) AS total, sum(CASE WHEN s.isDomestic THEN 0 ELSE 1 END) AS wild, sum(CASE WHEN s.isDomestic THEN 1 ELSE 0 END) AS domestic;
// Expected: 62.
MATCH (:Taxon)-[r:CHILD_OF]->(:Taxon) RETURN count(r) AS taxonomyEdges;
// Expected: no rows.
MATCH (s:Statement) WHERE NOT (s)-[:SUBJECT]->() OR NOT (s)-[:SUPPORTED_BY]->(:SourceRecord)-[:IN_RELEASE]->(:DatasetRelease)-[:FROM_SOURCE]->(:Source) RETURN s.id AS brokenProvenance;
// Expected: 0 until source publication review has been completed.
MATCH (o:Occurrence) WHERE o.isPublic RETURN count(o) AS publicPoints;
// Private overlay expected: 38.
MATCH (a:Assessment) RETURN count(a) AS assessments;
// Inspect an actual sourced record and its typed timestamp.
MATCH (s:Species {scientificName:'Panthera tigris'})<-[:SUBJECT]-(st:Statement)-[:SUPPORTED_BY]->(r:SourceRecord)-[:IN_RELEASE]->(d:DatasetRelease) RETURN st.predicate, st.valueString, r.locator, d.version, d.retrievedAt LIMIT 20;
