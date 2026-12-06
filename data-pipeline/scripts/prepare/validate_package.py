"""Independent disk-backed validation of the serialized graph and all dependencies."""
import argparse
import json
import math
import sqlite3
import tempfile
from collections import Counter, defaultdict
from datetime import date, datetime
from pathlib import Path
from build_package import BASE, ROOT, rows, sha

REQUIRED = {
    'Taxon': ['rank', 'scientificName', 'taxonomyVersion'],
    'Region': ['kind', 'name'], 'Source': ['name', 'homepage', 'sourceKind'],
    'DatasetRelease': ['version', 'retrievedAt', 'license', 'rightsStatus', 'checksum'],
    'SourceRecord': ['recordKey', 'locator', 'retrievedAt', 'rightsStatus'],
    'Statement': ['predicate', 'valueKind', 'reviewStatus', 'isSelected', 'extractionMethod'],
    'ImportRun': ['pipelineVersion', 'startedAt', 'status'],
    'Occurrence': ['gbifId', 'datasetKey', 'isGeospatiallyValid', 'isPublic'],
    'Assessment': ['assessmentId', 'scheme', 'scope', 'assessedName', 'sourceUrl'],
    'ConservationStatus': ['scheme', 'code', 'nameZh'], 'Habitat': ['scheme', 'code'], 'Threat': ['scheme', 'code']}
RELATIONS = {'FROM_SOURCE', 'IN_RELEASE', 'INGESTED_IN', 'SUBJECT', 'OBJECT', 'SUPPORTED_BY',
             'CHILD_OF', 'REPORTED_IN', 'HAS_OCCURRENCE', 'HAS_ASSESSMENT', 'HAS_STATUS', 'OCCUPIES', 'IDENTIFIES_THREAT'}
BOOLS = {'isDomestic', 'isExtinct', 'taxonomyFlagged', 'isSelected', 'isPublic', 'isGeospatiallyValid', 'isLatestInSource', 'valueBoolean'}
DATES = {'createdAt', 'updatedAt', 'retrievedAt', 'startedAt'}


def properties(p):
    if not isinstance(p, dict):
        raise ValueError('Properties must be a map')
    for key, v in p.items():
        if v is None or isinstance(v, dict):
            raise ValueError(f'Unsupported property {key}')
        values = v if isinstance(v, list) else [v]
        if not all(type(x) in (bool, str, int, float) for x in values):
            raise ValueError(f'Unsupported values {key}')
        if len({type(x) for x in values}) > 1:
            raise ValueError(f'Mixed list {key}')
        if any(isinstance(x, float) and not math.isfinite(x) for x in values):
            raise ValueError('Nonfinite number')
        if key in BOOLS and type(v) is not bool:
            raise ValueError(f'Not boolean: {key}')
        if key in DATES:
            if datetime.fromisoformat(v).tzinfo is None:
                raise ValueError('Timezone missing')
        if key in ('eventDate', 'assessmentDate'):
            date.fromisoformat(v)
        if key in ('location', 'typeLocalityPoint'):
            if len(v) != 2 or not -180 <= v[0] <= 180 or not -90 <= v[1] <= 90:
                raise ValueError('Invalid WGS84 point')


def validate(path, write_report=True):
    path = Path(path).resolve()
    packages = []
    def visit(p):
        if p in packages:
            return
        m = json.loads((p / 'manifest.json').read_text())
        for dep in m['dependencies']:
            visit((p / dep).resolve())
        packages.append(p)
    visit(path)
    counts, checks = Counter(), []
    with tempfile.TemporaryDirectory(prefix='felidae-validate-') as td:
        db = sqlite3.connect(str(Path(td) / 'graph.db'))
        db.executescript('''PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;
        CREATE TABLE n(id TEXT PRIMARY KEY, label TEXT, p TEXT);
        CREATE TABLE e(s TEXT,t TEXT,k TEXT,kind TEXT,p TEXT,PRIMARY KEY(s,kind,t,k));
        CREATE TABLE evidence(s TEXT,t TEXT,kind TEXT,st TEXT);
        ''')
        own_counts = Counter()
        for package in packages:
            m = json.loads((package / 'manifest.json').read_text())
            for relative, expected in m['files'].items():
                p = (package / relative).resolve()
                if not p.is_relative_to(package) or sha(p) != expected:
                    raise ValueError(f'Checksum failed: {p}')
            for relative, expected in m['inputs'].items():
                if sha(ROOT / relative) != expected:
                    raise ValueError(f'Stale input: {relative}')
            actual = Counter()
            for p in sorted((package / 'nodes').glob('*.csv')):
                for r in rows(p):
                    labels = r['labels'].split(';'); props = json.loads(r['propertiesJson'])
                    properties(props)
                    if not r['id'] or 'Entity' not in labels or labels[-1] != p.stem:
                        raise ValueError('Node ID/label invalid')
                    for label in labels:
                        for key in ['createdAt', 'updatedAt'] + REQUIRED.get(label, []):
                            if key not in props or props[key] == '':
                                raise ValueError(f'{r["id"]} missing {key}')
                    if props.get('rightsStatus') and props['rightsStatus'] not in {'approved', 'restricted', 'pending', 'unknown'}:
                        raise ValueError('Rights enum invalid')
                    if p.stem == 'Statement':
                        kind = props['valueKind']
                        scalar = [k for k in ('valueString', 'valueNumber', 'valueBoolean', 'valueDate') if k in props]
                        if (kind == 'entity' and scalar) or (kind != 'entity' and len(scalar) != 1):
                            raise ValueError('Statement value cardinality')
                    if p.stem == 'Occurrence' and (props['isPublic'] or props.get('rightsStatus') != 'pending'):
                        raise ValueError('Unapproved public coordinates')
                    if package.name == 'public' and props.get('rightsStatus') in ('restricted', 'pending', 'unknown'):
                        raise ValueError('Public rights leak')
                    db.execute('INSERT INTO n VALUES(?,?,?)', (r['id'], p.stem, r['propertiesJson']))
                    actual['nodes/' + p.stem] += 1
            for p in sorted((package / 'relationships').glob('*.csv')):
                if p.stem not in RELATIONS:
                    raise ValueError(f'Unknown relationship {p.stem}')
                for r in rows(p):
                    prop = json.loads(r['propertiesJson']); properties(prop)
                    db.execute('INSERT INTO e VALUES(?,?,?,?,?)', (r['sourceId'], r['targetId'], r['factKey'], p.stem, r['propertiesJson']))
                    if p.stem not in {'SUBJECT', 'OBJECT', 'SUPPORTED_BY', 'IN_RELEASE', 'INGESTED_IN', 'FROM_SOURCE'}:
                        if not prop.get('updatedAt') or not prop.get('statementIds'):
                            raise ValueError('Projection without evidence')
                        db.executemany('INSERT INTO evidence VALUES(?,?,?,?)', [(r['sourceId'], r['targetId'], p.stem, st) for st in prop['statementIds']])
                    actual['relationships/' + p.stem] += 1
            if dict(actual) != m['counts']:
                raise ValueError('Manifest count mismatch')
            counts.update(actual)
            if package == path:
                own_counts.update(actual)
        db.executescript('CREATE INDEX edge_kind_s ON e(kind,s); CREATE INDEX edge_t ON e(t);')
        def zero(sql, name):
            n = db.execute(sql).fetchone()[0]
            if n:
                raise ValueError(f'{name}: {n}')
            checks.append(name)
        zero('SELECT count(*) FROM e LEFT JOIN n a ON e.s=a.id LEFT JOIN n b ON e.t=b.id WHERE a.id IS NULL OR b.id IS NULL', 'no_dangling_endpoints')
        for label, relation, number in [('Statement', 'SUBJECT', 1), ('SourceRecord', 'IN_RELEASE', 1), ('DatasetRelease', 'FROM_SOURCE', 1), ('Statement', 'SUPPORTED_BY', 1)]:
            zero(f"SELECT count(*) FROM n WHERE label='{label}' AND (SELECT count(*) FROM e WHERE e.s=n.id AND kind='{relation}') {'<' if relation == 'SUPPORTED_BY' else '!='} {number}", label + '_' + relation + '_cardinality')
        zero("SELECT count(*) FROM n WHERE label='Statement' AND (SELECT count(*) FROM e WHERE s=n.id AND kind='OBJECT') != CASE WHEN json_extract(p,'$.valueKind')='entity' THEN 1 ELSE 0 END", 'statement_object_cardinality')
        zero('''SELECT count(*) FROM evidence v LEFT JOIN n st ON v.st=st.id
        WHERE st.label IS NOT 'Statement' OR json_extract(st.p,'$.predicate')!=v.kind
        OR json_extract(st.p,'$.isSelected')!=1 OR json_extract(st.p,'$.reviewStatus')!='accepted'
        OR NOT EXISTS(SELECT 1 FROM e WHERE s=v.st AND kind='SUBJECT' AND t=v.s)
        OR NOT EXISTS(SELECT 1 FROM e WHERE s=v.st AND kind='OBJECT' AND t=v.t)''', 'projection_selected_evidence_matches')
        zero("SELECT count(*) FROM e JOIN n a ON e.s=a.id JOIN n b ON e.t=b.id WHERE kind='SUPPORTED_BY' AND (a.label!='Statement' OR b.label!='SourceRecord')", 'support_endpoint_types')
        taxa = {i: (label, json.loads(p)) for i, label, p in db.execute("SELECT * FROM n WHERE label IN ('Species','Genus','Subfamily','Family')")}
        parent = {}
        ranks = {'Species': 3, 'Genus': 2, 'Subfamily': 1, 'Family': 0}
        for child, par in db.execute("SELECT s,t FROM e WHERE kind='CHILD_OF'"):
            if child in parent or child not in taxa or par not in taxa or ranks[taxa[child][0]] != ranks[taxa[par][0]] + 1:
                raise ValueError('Taxonomy cycle/rank/multiple parents')
            parent[child] = par
        if len(taxa) != 63 or len(parent) != 62:
            raise ValueError('Taxonomy coverage')
        species = [p for label, p in taxa.values() if label == 'Species']
        if len(species) != 46 or sum(p['isDomestic'] for p in species) != 1 or any(p['isExtinct'] for p in species):
            raise ValueError('Species baseline mismatch')
        expected_types = {'CHILD_OF': ({'Species','Genus','Subfamily'}, {'Genus','Subfamily','Family'}),
                          'REPORTED_IN': ({'Species'}, {'Region'}), 'HAS_OCCURRENCE': ({'Species'}, {'Occurrence'}),
                          'HAS_ASSESSMENT': ({'Species'}, {'Assessment'}), 'HAS_STATUS': ({'Assessment'}, {'ConservationStatus'}),
                          'OCCUPIES': ({'Species'}, {'Habitat'}), 'IDENTIFIES_THREAT': ({'Assessment'}, {'Threat'})}
        for kind, (starts, ends) in expected_types.items():
            for a, b in db.execute('SELECT a.label,b.label FROM e JOIN n a ON e.s=a.id JOIN n b ON e.t=b.id WHERE kind=?', (kind,)):
                if a not in starts or b not in ends:
                    raise ValueError('Invalid model direction: ' + kind)
        checks.append('model_relationship_directions')
        zero("SELECT count(*) FROM n WHERE label='Assessment' AND (SELECT count(*) FROM e WHERE e.s=n.id AND kind='HAS_STATUS') != 1", 'assessment_one_status')
        zero("SELECT count(*) FROM n WHERE label='Occurrence' AND (SELECT count(*) FROM e WHERE e.t=n.id AND kind='HAS_OCCURRENCE') != 1", 'occurrence_one_taxon')
        checks += ['unique_ids_and_relationships', 'typed_properties', 'taxonomy_acyclic_unique_parent',
                   '46_species_45_wild_1_domestic', 'checksums_and_input_freshness', 'manifest_counts', 'public_rights_separation']
        # Reconcile every GBIF input record, including records withheld from graph projection.
        if (path / 'occurrence-disposition.csv').exists():
            dispositions = Counter(r['disposition'] for r in rows(path / 'occurrence-disposition.csv'))
            if sum(dispositions.values()) != 780569 or dispositions['local_only'] != own_counts['nodes/Occurrence']:
                raise ValueError('GBIF accounting mismatch')
            checks.append('all_780569_gbif_records_accounted')
        result = dict(passed=True, package=path.name, checks=checks, counts=dict(own_counts),
                      dependencyInclusiveCounts=dict(counts), databaseImportExecuted=False,
                      limitations=['Offline validation; Neo4j runtime import has not been executed.',
                                   'Quarantined scientific/rights claims are not selected graph facts.'])
        db.close()
    if write_report:
        (path / 'quality.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    return result


if __name__ == '__main__':
    p = argparse.ArgumentParser(); p.add_argument('package', nargs='?', type=Path, default=BASE / 'formal')
    print(json.dumps(validate(p.parse_args().package), ensure_ascii=False, indent=2))
