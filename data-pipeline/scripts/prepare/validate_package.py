"""Independent disk-backed validation of the serialized graph and all dependencies."""
import argparse
import json
import math
import sqlite3
import tempfile
from collections import Counter, defaultdict
from datetime import date, datetime
from pathlib import Path
from build_package import BASE, ROOT, digest, rows, sha
import localization as zh
import fact_baseline

PROJECTIONS = {'CHILD_OF', 'REPORTED_IN', 'HAS_OCCURRENCE', 'HAS_ASSESSMENT', 'HAS_STATUS', 'OCCUPIES', 'IDENTIFIES_THREAT'}
DISPLAY_GROUPS = {'suitability': 'suitability', 'season': 'season',
                  'timing': 'threatTiming', 'scope': 'threatScope'}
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
    vocab = zh.load()
    vocabulary_files = zh.file_checksums()
    counts, checks = Counter(), []
    seen_values = defaultdict(set)
    def collect_enum_values(props, entity=None, relation=None):
        for field, raw in props.items():
            group = zh.enum_group_for(vocab, field, entity=entity, relation=relation)
            if not group:
                continue
            for value in raw if isinstance(raw, list) else (raw,):
                if value is not None and value != '':
                    seen_values[group].add(str(value))

    with tempfile.TemporaryDirectory(prefix='felidae-validate-') as td:
        db = sqlite3.connect(str(Path(td) / 'graph.db'))
        db.executescript('''PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;
        CREATE TABLE n(id TEXT PRIMARY KEY, label TEXT, p TEXT);
        CREATE TABLE e(s TEXT,t TEXT,k TEXT,kind TEXT,p TEXT,PRIMARY KEY(s,kind,t,k));
        CREATE TABLE evidence(s TEXT,t TEXT,kind TEXT,st TEXT);
        ''')
        own_counts = Counter()
        own_editorial = Counter()
        exported_vocabularies = []
        for package in packages:
            m = json.loads((package / 'manifest.json').read_text())
            localization = m.get('zhLocalization')
            if not localization or localization['vocabularyFingerprint'] != zh.fingerprint():
                raise ValueError('Chinese vocabulary version mismatch')
            if localization['vocabularyFiles'] != vocabulary_files:
                raise ValueError('Chinese vocabulary checksum mismatch')
            display = m.get('displayVocabulary')
            if (not display or display.get('file') not in m['files']
                    or display.get('version') != zh.VERSION
                    or display.get('vocabularyFingerprint') != zh.fingerprint()
                    or sha(package / display['file']) != display['sha256']):
                raise ValueError('Display vocabulary registration mismatch')
            display_text = (package / display['file']).read_text(encoding='utf-8').strip()
            if display_text != zh.js(zh.export_display_vocabulary(vocab)):
                raise ValueError('Display vocabulary content mismatch')
            exported_vocabularies.append(json.loads(display_text))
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
                    collect_enum_values(props, entity=p.stem)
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
                    # Chinese display layer: only reviewed vocabulary values, no Latin/English fill-ins.
                    for key, value in props.items():
                        if key.endswith('Zh') and not zh.has_han(value):
                            raise ValueError(f'{r["id"]} {key} is not Chinese: {value!r}')
                    wanted = zh.expected_zh(p.stem, props, vocab, r['id'])
                    for key, value in wanted.items():
                        if props.get(key) != value:
                            raise ValueError(f'{r["id"]} {key} missing or not from vocabulary')
                    for key in props:
                        if key.endswith('Zh') and key not in wanted:
                            raise ValueError(f'{r["id"]} {key} has no vocabulary mapping')
                    if p.stem == 'Species':
                        entry = vocab['species']['entries'][r['id'].removeprefix('mdd:')]
                        if props['scientificName'] != entry['scientificName'] or props['nameEn'] != entry['nameEn']:
                            raise ValueError('Species identity changed by localization')
                        name = props.get('nameZh', '')
                        if any(word in name for word in ('属', '亚科')) or name in (props['scientificName'], props['nameEn']):
                            raise ValueError('Invalid species Chinese name')
                    if p.stem == 'Region':
                        node_id = r['id']
                        code = node_id if node_id.startswith('continent:') else (
                            'XK' if node_id.startswith('cldr:') else node_id.removeprefix('iso3166:'))
                        entry = vocab['regions']['entries'][code]
                        if props['name'] != entry['nameEn']:
                            raise ValueError('Region original name changed')
                        if node_id.startswith('iso3166:') and props.get('iso2') not in ('', code):
                            raise ValueError('Region code changed')
                    if p.stem in ('Habitat', 'Threat'):
                        entry = vocab[p.stem.lower() + 's']['entries'][props['code']]
                        if props['nameEn'] != entry['nameEn'] or props['scheme'] != entry['scheme']:
                            raise ValueError('Classification term identity changed')
                    db.execute('INSERT INTO n VALUES(?,?,?)', (r['id'], p.stem, r['propertiesJson']))
                    actual['nodes/' + p.stem] += 1
                    if package == path and props.get('layer') == 'editorial':
                        own_editorial[p.stem] += 1
            for p in sorted((package / 'relationships').glob('*.csv')):
                if p.stem not in RELATIONS:
                    raise ValueError(f'Unknown relationship {p.stem}')
                for r in rows(p):
                    prop = json.loads(r['propertiesJson']); properties(prop)
                    collect_enum_values(prop, relation=p.stem)
                    for key, value in prop.items():
                        if key.endswith('Zh'):
                            if not zh.has_han(value):
                                raise ValueError(f'{p.stem} {key} is not Chinese')
                            base = key[:-2]
                            group = zh.enum_group_for(vocab, base, relation=p.stem)
                            if group != DISPLAY_GROUPS.get(base) or prop.get(base) is None:
                                raise ValueError(f'{p.stem} {key} has no contextual source term')
                            expected = zh.accepted_enum(vocab, group, prop[base])
                            if expected != value:
                                raise ValueError(f'{p.stem} {key} does not match vocabulary')
                    if p.stem in PROJECTIONS:
                        context = {k: v for k, v in prop.items()
                                   if k not in ('factKey', 'statementIds', 'taxonomyVersion', 'updatedAt')
                                   and not k.endswith('Zh')}
                        if r['factKey'] != digest(r['sourceId'], p.stem, r['targetId'], context):
                            raise ValueError('Display properties changed factKey')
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
        display_gaps = []
        for group, values in sorted(seen_values.items()):
            for value in sorted(values, key=str):
                resolved = zh.resolve_enum(vocab, group, value, gaps=display_gaps, source=path.name)
                for exported in exported_vocabularies:
                    if zh.resolve_display_enum(exported, group, value) != resolved:
                        raise ValueError(f'Display vocabulary cannot resolve {group}: {value}')
        # Unknown codes fall back to the original value by design; they are
        # reported as coverage gaps but never break validation or export.
        if display_gaps:
            checks.append(f'display_vocabulary_gaps_recorded_{len(display_gaps)}')
        else:
            checks.append(f'all_actual_enum_values_resolve_{len(seen_values)}_groups')
        db.executescript('CREATE INDEX edge_kind_s ON e(kind,s); CREATE INDEX edge_t ON e(t);')
        # Editorial translation layer is counted apart from original biological facts.
        def check_zero(sql, name):
            n = db.execute(sql).fetchone()[0]
            if n:
                raise ValueError(f'{name}: {n}')
            checks.append(name)

        editorial = json.loads((path / 'manifest.json').read_text())['zhLocalization']['editorial']
        actual_editorial = dict(editorialStatements=own_editorial['Statement'],
                                editorialSourceRecords=own_editorial['SourceRecord'])
        if actual_editorial != editorial:
            raise ValueError('Editorial layer count mismatch')
        checks.append('editorial_layer_independent_counts')
        check_zero("""SELECT count(*) FROM n st WHERE st.label='Statement' AND json_extract(st.p,'$.layer')='editorial'
        AND (st.id NOT LIKE 'zh:%' OR NOT EXISTS(SELECT 1 FROM e WHERE e.s=st.id AND kind='SUPPORTED_BY'
        AND e.t IN (SELECT id FROM n WHERE label='SourceRecord' AND json_extract(p,'$.layer')='editorial')))""",
             'editorial_statements_have_editorial_evidence')
        check_zero(f"""SELECT count(*) FROM n sr WHERE sr.label='SourceRecord' AND json_extract(sr.p,'$.layer')='editorial'
        AND NOT EXISTS(SELECT 1 FROM e WHERE e.s=sr.id AND kind='IN_RELEASE' AND e.t='{zh.ZH_RELEASE}')""",
             'editorial_records_in_separate_release')
        check_zero("SELECT count(*) FROM n WHERE label='Statement' AND json_extract(p,'$.predicate') LIKE 'display%' AND COALESCE(json_extract(p,'$.layer'),'')!='editorial'",
             'no_undeclared_display_statements')
        if path.name == 'formal':
            baseline = json.loads((path / 'manifest.json').read_text())['validationBaseline']
            if baseline['sha256'] != sha(fact_baseline.BASELINE):
                raise ValueError('Fact baseline checksum mismatch')
            non_ed_nodes = db.execute("SELECT count(*) FROM n WHERE COALESCE(json_extract(p,'$.layer'),'')!='editorial'").fetchone()[0]
            non_ed_edges = db.execute("SELECT count(*) FROM e WHERE s NOT LIKE 'zh:%' AND s NOT LIKE 'localization:%'").fetchone()[0]
            if (non_ed_nodes, non_ed_edges) != (482939, 969095):
                raise ValueError(f'Fact baseline changed: {non_ed_nodes} nodes, {non_ed_edges} relationships')
            checks.append('original_fact_baseline_482939_nodes_969095_relationships')
            table_count = fact_baseline.validate(path)
            checks.append(f'original_fact_content_{table_count}_tables_sha256')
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
                      displayVocabularyGaps=display_gaps,
                      limitations=['Offline validation; Neo4j runtime import has not been executed.',
                                   'Quarantined scientific/rights claims are not selected graph facts.'])
        db.close()
    if write_report:
        (path / 'quality.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    return result


if __name__ == '__main__':
    p = argparse.ArgumentParser(); p.add_argument('package', nargs='?', type=Path, default=BASE / 'formal')
    print(json.dumps(validate(p.parse_args().package), ensure_ascii=False, indent=2))
