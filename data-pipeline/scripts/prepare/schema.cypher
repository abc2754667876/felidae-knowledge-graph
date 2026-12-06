CREATE CONSTRAINT entity_id_unique IF NOT EXISTS FOR (n:Entity) REQUIRE n.id IS UNIQUE;
CREATE INDEX taxon_scientific_name IF NOT EXISTS FOR (t:Taxon) ON (t.scientificName);
CREATE INDEX taxon_rank_version IF NOT EXISTS FOR (t:Taxon) ON (t.rank,t.taxonomyVersion);
CREATE INDEX statement_predicate IF NOT EXISTS FOR (s:Statement) ON (s.predicate,s.reviewStatus);
CREATE INDEX occurrence_dataset IF NOT EXISTS FOR (o:Occurrence) ON (o.datasetKey);
CREATE POINT INDEX occurrence_location IF NOT EXISTS FOR (o:Occurrence) ON (o.location);
CREATE FULLTEXT INDEX taxon_names IF NOT EXISTS FOR (t:Taxon) ON EACH [t.scientificName,t.nameZh,t.nameEn,t.aliases];
