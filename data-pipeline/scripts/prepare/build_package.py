"""Deterministic, offline pre-Neo4j release builder (stdlib only).

CSV propertiesJson is a typed JSON map, consumed by import_package.py, not
neo4j-admin CSV. Private overlays must be imported after the public base.
"""
import csv
import hashlib
import json
import math
import shutil
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

import localization as zh
import fact_baseline

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / 'exports/neo4j-preimport'
STAMP = '2026-12-06T00:00:00+08:00'  # logical release time; not a fabricated retrieval time
VERSION = 'preimport-4-zh'  # immutable release: shared display vocabulary for codes and field titles
MDD = 'data/raw/mdd/v2.5/MDD_v2.5_6904species.csv'


def js(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)


def digest(*parts):
    return hashlib.sha256(js(parts).encode()).hexdigest()


def sha(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda: f.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def rows(path):
    with Path(path).open(encoding='utf-8-sig', newline='') as f:
        yield from csv.DictReader(f)


def clean(v):
    return '' if v in ('', 'NA', 'N/A', None) else v.strip()


def boolean(v):
    if v not in ('0', '1'):
        raise ValueError(f'Not a strict boolean: {v!r}')
    return v == '1'


class Graph:
    def __init__(self, name, dependencies=()):
        self.path = BASE / name
        self.path.mkdir(parents=True, exist_ok=True)
        self.dependencies = list(dependencies)
        self.handles = {}
        self.counts = Counter()
        self.small = {}
        self.inputs = {}
        self.retrievals = {'editorial': STAMP}
        self.stamp = STAMP
        self.extra = {}
        self.run = f'run:{VERSION}:{name}'
        self.node('ImportRun', self.run, pipelineVersion=VERSION, startedAt=STAMP,
                  status='prepared', reportUri='quality.json')

    def writer(self, kind, key, fields):
        identity = kind, key
        if identity not in self.handles:
            folder = self.path / kind
            if not folder.exists():
                folder.mkdir(parents=True, exist_ok=True)
            f = (folder / f'{key}.csv').open('w', encoding='utf-8', newline='')
            w = csv.DictWriter(f, fieldnames=fields, lineterminator='\n')
            w.writeheader()
            self.handles[identity] = f, w
        return self.handles[identity][1]

    def node(self, label, id, unique=False, **props):
        props = {k: v for k, v in props.items() if v is not None and v != '' and v != []}
        if unique:
            if id in self.small:
                if self.small[id] != (label, props):
                    raise ValueError(f'Inconsistent entity: {id}')
                return id
            self.small[id] = label, props
        props = dict(props, createdAt=STAMP, updatedAt=STAMP)
        labels = ['Entity'] + (['Taxon', label] if label in ('Family', 'Subfamily', 'Genus', 'Species') else [label])
        self.writer('nodes', label, ['id', 'labels', 'propertiesJson']).writerow(
            dict(id=id, labels=';'.join(labels), propertiesJson=js(props)))
        self.counts['nodes/' + label] += 1
        return id

    def edge(self, kind, start, end, **props):
        key = props.get('factKey') or digest(start, kind, end, props)
        self.writer('relationships', kind, ['sourceId', 'targetId', 'factKey', 'propertiesJson']).writerow(
            dict(sourceId=start, targetId=end, factKey=key, propertiesJson=js(dict(props, factKey=key))))
        self.counts['relationships/' + kind] += 1

    def input(self, relative):
        if relative not in self.inputs:
            self.inputs[relative] = sha(ROOT / relative)
        return relative

    def release(self, key, name, homepage, version, license, rights, retrieved, raw):
        src = 'source:' + key
        rel = key + ':' + version
        checksum = sha(ROOT / self.input(raw))
        self.retrievals[rel] = retrieved
        self.node('Source', src, unique=True, name=name, homepage=homepage, sourceKind=key)
        self.node('DatasetRelease', rel, unique=True, version=version, license=license,
                  rightsStatus=rights, retrievedAt=retrieved, downloadUrl=homepage,
                  checksum=checksum, citation=name,
                  retrievedAtBasis='local_archive_mtime' if key == 'gbif' else 'collection_report_completedAt')
        self.edge('FROM_SOURCE', rel, src)
        return rel

    def record(self, release, file, key, rights='approved', **props):
        rid = 'record:' + digest(release, file, str(key))
        self.node('SourceRecord', rid, recordKey=str(key), locator=f'{file}#record={key}',
                  rawUri=file, checksum=self.inputs.get(file), retrievedAt=props.pop('retrievedAt', self.retrievals[release]),
                  rightsStatus=rights, **props)
        self.edge('IN_RELEASE', rid, release)
        self.edge('INGESTED_IN', rid, self.run)
        return rid

    def statement(self, subject, record, field, predicate, value=None, obj=None,
                  raw=None, qualifiers=None, selected=True, review='accepted', **props):
        qualifiers = qualifiers or {}
        sid = 'statement:' + digest(record, field, predicate, obj if obj else value, qualifiers)
        kind = 'entity' if obj else 'boolean' if isinstance(value, bool) else 'number' if isinstance(value, (float, int)) else 'string'
        vp = {} if obj else {dict(boolean='valueBoolean', number='valueNumber', string='valueString')[kind]: value}
        self.node('Statement', sid, predicate=predicate, valueKind=kind, reviewStatus=review,
                  isSelected=selected, extractionMethod='structured', taxonomyVersion='MDD-2.5',
                  originalField=field, rawValue=js(raw) if not isinstance(raw, str) else raw,
                  qualifiersJson=js(qualifiers), **vp, **props)
        self.edge('SUBJECT', sid, subject)
        self.edge('SUPPORTED_BY', sid, record)
        if obj:
            self.edge('OBJECT', sid, obj)
        return sid

    def project(self, kind, start, end, statements, display=None, **context):
        # Display-only properties are not part of factKey identity.
        self.edge(kind, start, end, factKey=digest(start, kind, end, context),
                  statementIds=sorted(set(statements)), taxonomyVersion='MDD-2.5', updatedAt=STAMP,
                  **context, **(display or {}))

    def finish(self):
        for f, _ in self.handles.values():
            f.close()
        # Self-contained display lookup side table: no graph rows are added.
        display = json.dumps(zh.export_display_vocabulary(), ensure_ascii=False,
                             sort_keys=True, separators=(',', ':')) + '\n'
        display_path = self.path / 'display-vocabulary.json'
        display_path.write_text(display, encoding='utf-8')
        files = {str(p.relative_to(self.path)): sha(p) for p in sorted(self.path.rglob('*.csv'))}
        files['display-vocabulary.json'] = sha(display_path)
        manifest = dict(formatVersion=1, release=VERSION, package=self.path.name,
                        logicalCreatedAt=STAMP, dependencies=self.dependencies, counts=dict(sorted(self.counts.items())),
                        inputs=self.inputs, files=files,
                        displayVocabulary=dict(file='display-vocabulary.json', sha256=files['display-vocabulary.json'],
                                               version=zh.VERSION, vocabularyFingerprint=zh.fingerprint()),
                        importFormat='CSV with typed propertiesJson; use supplied Python driver importer',
                        temporalTypes={'createdAt': 'datetime', 'updatedAt': 'datetime', 'retrievedAt': 'datetime',
                                       'startedAt': 'datetime', 'assessmentDate': 'date', 'eventDate': 'date'},
                        pointTypes=['location', 'typeLocalityPoint'])
        manifest.update(self.extra)
        (self.path / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
        return manifest


def public_graph(vocab, stats):
    g = Graph('public')
    for name in zh.FILES:
        g.input('config/zh/' + name)
    g.input('config/zh/README.md')
    zh.register_release(g, vocab)
    stats['editorialSourceRecords'] += len(zh.FILES)  # one source record per vocabulary file
    collection = json.loads((ROOT / 'reports/collection.json').read_text())
    retrieved = collection['completedAt']
    rel = g.release('mdd', 'Mammal Diversity Database v2.5 — American Society of Mammalogists',
                    'https://zenodo.org/records/21654811', '2.5', 'CC-BY-4.0', 'approved', retrieved, MDD)
    g.input('data/interim/mdd/v2.5/region_distribution.csv')
    g.input('config/mdd-region-codes.json')
    g.input('data/interim/mdd/v2.5/species.csv')
    g.input('data/interim/mdd/v2.5/common_name_aliases.csv')
    g.input('reports/collection.json')
    species = list(rows(ROOT / 'data/interim/mdd/v2.5/species.csv'))
    raw = {r['id']: r for r in rows(ROOT / MDD) if r['family'] == 'Felidae'}
    records = {mid: g.record(rel, MDD, mid, retrievedAt=retrieved, license='CC-BY-4.0') for mid in raw}
    parent_evidence = defaultdict(list)
    high = {}
    status_cache = {}
    region_cache = {}
    for s in species:
        mid = s['mddId']; sid = 'mdd:' + mid; r = raw[mid]; rec = records[mid]
        parent = None
        for rank in ('family', 'subfamily', 'genus'):
            name = s[rank]; tid = f'mdd:2.5:{rank}:{name}'
            if tid not in high:
                high_props = zh.apply_name(g, tid, dict(rank=rank, scientificName=name, taxonomyVersion='MDD-2.5'),
                                           vocab, 'higherTaxa', f'{rank}:{name}', stats)
                high[tid] = (rank.title(), high_props)
            g.statement(tid, rec, rank, 'scientificName', name, raw=r[rank])
            if parent:
                st = g.statement(tid, rec, rank, 'CHILD_OF', obj=parent)
                parent_evidence[tid, parent].append(st)
            parent = tid
        props = dict(rank='species', scientificName=s['scientificName'], nameEn=s['commonNameEn'], mddId=mid,
                     isDomestic=boolean(s['isDomestic']), isExtinct=boolean(s['isExtinct']),
                     taxonomyFlagged=boolean(r['flagged']), taxonomyVersion='MDD-2.5')
        fields = {'scientificName': 'sciName', 'nameEn': 'mainCommonName', 'isDomestic': 'domestic',
                  'isExtinct': 'extinct', 'taxonomyFlagged': 'flagged'}
        for field, prop in [('authoritySpeciesAuthor', 'authority'), ('authoritySpeciesYear', 'authorityYear'),
                            ('subspecies', 'subspeciesRaw'), ('taxonomyNotes', 'taxonomyNotes'), ('typeLocality', 'typeLocality')]:
            if clean(r[field]):
                props[prop] = clean(r[field]); fields[prop] = field
        for prop, field in fields.items():
            g.statement(sid, rec, field, prop, props[prop], raw=r[field])
        lat, lon = clean(r['typeLocalityLatitude']), clean(r['typeLocalityLongitude'])
        if lat and lon:
            point = [float(lon), float(lat)]
            if not (-180 <= point[0] <= 180 and -90 <= point[1] <= 90):
                raise ValueError('Invalid type locality')
            props['typeLocalityPoint'] = point
            g.statement(sid, rec, 'typeLocalityLatitude|typeLocalityLongitude', 'typeLocalityPoint', js(point), raw=[lat, lon])
        aliases = [a['commonNameEn'] for a in rows(ROOT / 'data/interim/mdd/v2.5/common_name_aliases.csv') if a['mddId'] == mid]
        if aliases:
            props['aliases'] = sorted(set(aliases))
            for alias in props['aliases']:
                g.statement(sid, rec, 'otherCommonNames', 'alias', alias, raw=r['otherCommonNames'])
        props = zh.apply_name(g, sid, props, vocab, 'species', mid, stats)
        g.node('Species', sid, **props)
        st = g.statement(sid, rec, 'genus', 'CHILD_OF', obj=parent)
        parent_evidence[sid, parent].append(st)
        code = s['mddStatusCode']
        if code:
            cid = 'iucn:status:' + code
            if code not in status_cache:
                status_cache[code] = zh.apply_enum(g, cid, dict(code=code, scheme='IUCN'), vocab,
                                                   'conservationStatus', code, 'nameZh', stats)
                g.node('ConservationStatus', cid, unique=True, **status_cache[code])
            g.statement(sid, rec, 'iucnStatus', 'reportedConservationStatus', obj=cid, raw=s['mddStatusRaw'],
                        qualifiers={'asName': s['mddStatusAsName'], 'sourceSnapshot': 'IUCN 2025-2 via MDD'},
                        taxonNameAtSource=s['mddStatusAsName'] or s['scientificName'])
        for name in filter(None, (clean(v) for v in r['continentDistribution'].split('|'))):
            if name == 'Domesticated':
                continue
            rid = 'continent:' + name
            if rid not in region_cache:
                region_cache[rid] = zh.apply_name(g, rid, dict(kind='continent', name=name), vocab,
                                                  'regions', rid, stats)
                g.node('Region', rid, unique=True, **region_cache[rid])
            st = g.statement(sid, rec, 'continentDistribution', 'REPORTED_IN', obj=rid, raw=r['continentDistribution'], qualifiers={'presenceQualifier': 'reported'})
            g.project('REPORTED_IN', sid, rid, [st], presenceQualifier='reported')
    for tid, (label, props) in sorted(high.items()):
        g.node(label, tid, **props)
    for (child, parent), evidence in sorted(parent_evidence.items()):
        g.project('CHILD_OF', child, parent, evidence)
    for r in rows(ROOT / 'data/interim/mdd/v2.5/region_distribution.csv'):
        rid = ('cldr:' if r['regionCode'] == 'XK' else 'iso3166:') + r['regionCode']
        if r['regionCode'] not in region_cache:
            region_cache[r['regionCode']] = zh.apply_name(g, rid, dict(kind='country', name=r['countryName'],
                                  iso2=r['regionCode'] if r['regionCode'] != 'XK' else '',
                                  codeSystem=r['regionCodeSystem']), vocab, 'regions', r['regionCode'], stats)
            g.node('Region', rid, unique=True, **region_cache[r['regionCode']])
        st = g.statement('mdd:' + r['mddId'], records[r['mddId']], 'countryDistribution', 'REPORTED_IN',
                         obj=rid, raw=r['countryNameRaw'], qualifiers={'presenceQualifier': r['presenceQualifier']})
        g.project('REPORTED_IN', 'mdd:' + r['mddId'], rid, [st], presenceQualifier=r['presenceQualifier'])
    g.extra['zhLocalization'] = zh.summary(vocab, dict(stats))
    g.finish()
    return species


def local_graph(species, vocab, zh_stats):
    g = Graph('private', ['../public'])
    iucn = 'data/interim/iucn/2026-2/clean/'
    report = json.loads((ROOT / 'reports/iucn-collection.json').read_text())
    retrieved = report['completedAt']
    path = iucn + 'aligned_latest_global_assessments.csv'
    rel = g.release('iucn', 'IUCN Red List (local non-commercial use only)', 'https://www.iucnredlist.org/',
                    '2026-2', 'IUCN terms — restricted', 'restricted', retrieved, path)
    g.input('config/taxon-decisions-v2.5.json')
    g.input('reports/iucn-collection.json')
    g.input('reports/gbif-full-download.json')
    known = {}
    trend_cache = {}  # one editorial source record per population-trend value
    for r in rows(ROOT / path):
        aid = 'iucn:assessment:' + r['assessmentId']; sid = 'mdd:' + r['mddId']
        raw_assessment = f"data/raw/iucn/2026-2/assessments/{r['assessmentId']}.json"
        g.input(raw_assessment)
        rec = g.record(rel, raw_assessment, r['assessmentId'], rights='restricted', retrievedAt=retrieved, citation=r['citation'])
        props = dict(assessmentId=r['assessmentId'], scheme='IUCN', scope='global', assessedName=r['iucnTaxonName'],
                     assessmentDate=r['assessmentDate'][:10], publicationYear=int(r['yearPublished']),
                     populationTrend=r['populationTrendEn'], isLatestInSource=True, sourceUrl=r['sourceUrl'], rightsStatus='restricted')
        props = zh.apply_enum(g, aid, props, vocab, 'populationTrend', r['populationTrendEn'],
                              'populationTrendZh', zh_stats, record_cache=trend_cache)
        g.node('Assessment', aid, **props)
        for key in ('scope', 'assessedName', 'assessmentDate', 'publicationYear', 'populationTrend', 'isLatestInSource'):
            g.statement(aid, rec, key, key, props[key], raw=props[key])
        st = g.statement(sid, rec, 'assessmentId', 'HAS_ASSESSMENT', obj=aid, qualifiers={'alignmentBasis': r['alignmentBasis']})
        g.project('HAS_ASSESSMENT', sid, aid, [st])
        cid = 'iucn:status:' + r['statusCode']
        st = g.statement(aid, rec, 'statusCode', 'HAS_STATUS', obj=cid)
        g.project('HAS_STATUS', aid, cid, [st])
        known[r['assessmentId']] = (aid, rec, sid)
    term_cache = {}  # one editorial declaration per unique classification code
    for filename, label, relation in [('latest_global_habitats.csv', 'Habitat', 'OCCUPIES'),
                                       ('latest_global_threats.csv', 'Threat', 'IDENTIFIES_THREAT')]:
        g.input(iucn + filename)
        for r in rows(ROOT / (iucn + filename)):
            if r['assessmentId'] not in known:
                continue  # assessments of unresolved concepts stay in quarantine
            aid, rec, sid = known[r['assessmentId']]
            obj = f'iucn:{label.lower()}:{r["code"]}'
            if obj not in term_cache:
                term_cache[obj] = zh.apply_name(g, obj, dict(scheme='IUCN', code=r['code'], nameEn=r['descriptionEn'],
                                            rightsStatus='restricted'), vocab, label.lower() + 's', r['code'], zh_stats)
                g.node(label, obj, unique=True, **term_cache[obj])
            context = {k: r[k] for k in ('suitability', 'season', 'timing', 'scope') if r.get(k)}
            display = {}
            groups = {'suitability': 'suitability', 'season': 'season',
                      'timing': 'threatTiming', 'scope': 'threatScope'}
            for source_key, group in groups.items():
                if source_key in context:
                    display[source_key + 'Zh'] = zh.accepted_enum(vocab, group, context[source_key])
            display = {k: v for k, v in display.items() if v}
            subject = sid if label == 'Habitat' else aid
            context['assessmentId'] = r['assessmentId']
            st = g.statement(subject, rec, filename + ':' + r['code'], relation, obj=obj, raw=r, qualifiers=context)
            g.project(relation, subject, obj, [st], display=display, **context)
    # Only quality-accepted records with unambiguous MDD concepts become local observations.
    path = 'data/interim/gbif/0004592-261203113834103/occurrences.csv'
    rel = g.release('gbif', 'GBIF occurrence download 10.15468/dl.tgugve', 'https://doi.org/10.15468/dl.tgugve',
                    '0004592-261203113834103', 'per-record', 'pending',
                    datetime.fromtimestamp((ROOT / 'data/raw/gbif/downloads/0004592-261203113834103/0004592-261203113834103.zip').stat().st_mtime, timezone.utc).isoformat(), path)
    stats = Counter()
    qfile = g.path / 'occurrence-disposition.csv'
    with qfile.open('w', encoding='utf-8', newline='') as f:
        w = csv.writer(f, lineterminator='\n'); w.writerow(['gbifID', 'disposition', 'reasonCodes'])
        for r in rows(ROOT / path):
            accepted = r['qualityClass'] == 'accepted' and bool(r['mddId'])
            disposition = 'local_only' if accepted else r['qualityClass']
            stats[disposition] += 1
            w.writerow([r['gbifID'], disposition, r['reasonCodes'] or ('publication_rights_pending' if accepted else '')])
            if not accepted:
                continue
            oid = 'gbif:occurrence:' + r['gbifID']
            rec = g.record(rel, path, r['gbifID'], rights='pending', license=r['license'])
            props = dict(gbifId=r['gbifID'], datasetKey=r['datasetKey'], occurrenceId=r['occurrenceID'],
                         location=[float(r['decimalLongitude']), float(r['decimalLatitude'])],
                         eventDateRaw=r['eventDate'], basisOfRecord=r['basisOfRecord'], occurrenceStatus=r['occurrenceStatus'],
                         coordinateUncertaintyM=float(r['coordinateUncertaintyInMeters']), issues=r['issue'].split(';') if r['issue'] else [],
                         isGeospatiallyValid=True, isPublic=False, rightsStatus='pending', license=r['license'])
            # A partial date or interval remains raw, without an invented day.
            if len(r['eventDate']) == 10:
                from datetime import date
                date.fromisoformat(r['eventDate']); props['eventDate'] = r['eventDate']
            g.node('Occurrence', oid, **props)
            st = g.statement('mdd:' + r['mddId'], rec, 'gbifID', 'HAS_OCCURRENCE', obj=oid, raw=r)
            g.project('HAS_OCCURRENCE', 'mdd:' + r['mddId'], oid, [st])
    (g.path / 'occurrence-summary.json').write_text(json.dumps(dict(stats), indent=2) + '\n')
    g.extra['zhLocalization'] = zh.summary(vocab, dict(zh_stats))
    g.finish()


def normalize_and_quarantine():
    out = BASE / 'private/review'
    if not out.exists():
        out.mkdir(parents=True, exist_ok=True)
    counts = {}
    copies = {'wikidata-names': 'data/interim/wikidata/mdd-v2.5/name_candidates.csv',
              'wikidata-claims': 'data/interim/wikidata/mdd-v2.5/claim_candidates.csv',
              'taxon-alignment': 'data/interim/taxon-mapping/v2.5/candidates.csv',
              'globi': 'data/interim/globi/mdd-v2.5-eats-candidates/candidates.csv',
              'trait-all-fields': 'data/interim/traits/all_field_candidates.csv',
              'iucn-conservation-actions': 'data/interim/iucn/2026-2/clean/latest_global_conservation_actions.csv',
              'status-conflicts': 'data/interim/iucn/2026-2/clean/status_projection.csv',
              'mdd-subspecies': 'data/interim/mdd/v2.5/subspecies_text.csv'}
    for name, relative in copies.items():
        shutil.copyfile(ROOT / relative, out / (name + '.csv'))
        counts[name] = sum(1 for _ in rows(ROOT / relative))
    # Normalize audited measurement units, retain candidate status and statistical identity.
    rules = {'5-1_AdultBodyMass_g': ('bodyMass', 'kg', .001, 'adult', 'source_aggregate'),
             '13-1_AdultHeadBodyLen_mm': ('headBodyLength', 'cm', .1, 'adult', 'source_aggregate'),
             '9-1_GestationLen_d': ('gestationLength', 'day', 1, '', 'source_aggregate'),
             '17-1_MaxLongevity_m': ('lifespan', 'year', 1/12, '', 'maximum'),
             '15-1_LitterSize': ('litterSize', 'offspring', 1, '', 'source_aggregate')}
    candidates = list(rows(ROOT / 'data/interim/traits/candidates.csv'))
    normalized = []
    for r in candidates:
        rule = rules.get(r['field'])
        extra = dict(predicate='', valueNumber='', unit='', conversionRule='', statistic='', lifeStage='',
                     disposition='quarantine', reason='context_or_concept_review')
        if rule and r['valueStatus'] != 'invalid':
            predicate, unit, factor, stage, statistic = rule
            value = float(r['rawValue']) * factor
            if not math.isfinite(value) or value <= 0:
                raise ValueError('Invalid numeric trait')
            extra.update(predicate=predicate, valueNumber=format(value, '.12g'), unit=unit,
                         conversionRule=f'raw * {factor:.12g}', statistic=statistic, lifeStage=stage)
        normalized.append(dict(r, **extra))
    with (out / 'normalized-traits.csv').open('w', encoding='utf-8', newline='') as f:
        w = csv.DictWriter(f, fieldnames=list(normalized[0]), lineterminator='\n'); w.writeheader(); w.writerows(normalized)
    counts['normalized-traits'] = len(normalized)
    summary = dict(counts=counts, numericConversions=sum(bool(r['unit']) for r in normalized),
                   policy='No unreviewed trait, P18 media, Chinese label, predation or taxon split is promoted to selected graph facts.',
                   nonSelectedFields='All 2031 non-missing trait cells retained; uncoded units remain unknown.',
                   iucnActions='Retained as assessment-scoped review data; outside v1 graph schema.')
    (out / 'disposition.json').write_text(json.dumps(summary, ensure_ascii=False, indent=2) + '\n')
    # Review artifacts also belong to the checksummed private package.
    mp = BASE / 'private/manifest.json'; m = json.loads(mp.read_text())
    m['files'] = {str(p.relative_to(mp.parent)): sha(p) for p in sorted(mp.parent.rglob('*')) if p.is_file() and p.name not in ('manifest.json', 'quality.json')}
    m['reviewSummary'] = summary
    for relative in list(copies.values()) + ['data/interim/traits/candidates.csv']:
        m['inputs'][relative] = sha(ROOT / relative)
    m['pipelineFiles'] = {str(p.relative_to(ROOT)): sha(p) for p in sorted(Path(__file__).parent.glob('*.py'))}
    mp.write_text(json.dumps(m, ensure_ascii=False, indent=2) + '\n')


def merge_formal(base=BASE):
    """Materialize one independent graph, excluding the review directory."""
    manifests = {name: json.loads((base / name / 'manifest.json').read_text())
                 for name in ('public', 'private')}
    formal = base / 'formal'
    if formal.exists():
        shutil.rmtree(formal)
    formal.mkdir(parents=True)
    merged = dict(manifests['public'])
    merged.update(package='formal', release=VERSION + '-formal', dependencies=[],
                  counts={}, inputs={}, files={}, purpose='Course project: unified formal import',
                  mergedFrom={name: sha(base / name / 'manifest.json') for name in manifests},
                  excludedCandidatesDirectory='../private/review')
    counts = Counter()
    zh_counts = Counter()
    for name, manifest in manifests.items():
        for key in ('temporalTypes', 'pointTypes'):
            if manifest[key] != merged[key]:
                raise ValueError('Incompatible property type contracts')
        local = manifest.get('zhLocalization')
        if local:
            if local['vocabularyFingerprint'] != merged.get('zhFingerprint', local['vocabularyFingerprint']):
                raise ValueError('Conflicting Chinese vocabulary versions')
            merged['zhFingerprint'] = local['vocabularyFingerprint']
            zh_counts.update(local['editorial'])
        counts.update(manifest['counts'])
        for relative, checksum in manifest['inputs'].items():
            if relative in merged['inputs'] and merged['inputs'][relative] != checksum:
                raise ValueError('Conflicting source snapshots: ' + relative)
            merged['inputs'][relative] = checksum
        for kind in ('nodes', 'relationships'):
            if not (formal / kind).exists():
                (formal / kind).mkdir(exist_ok=True)
            for source in sorted((base / name / kind).glob('*.csv')):
                relative = str(source.relative_to(base / name))
                if sha(source) != manifest['files'][relative]:
                    raise ValueError('Source package checksum failed: ' + relative)
                target = formal / relative
                with source.open('rb') as src:
                    header = src.readline()
                    if target.exists():
                        with target.open('rb') as existing:
                            if existing.readline() != header:
                                raise ValueError('Incompatible CSV headers: ' + relative)
                        with target.open('ab') as dst:
                            shutil.copyfileobj(src, dst)
                    else:
                        with target.open('wb') as dst:
                            dst.write(header)
                            shutil.copyfileobj(src, dst)
    for name in ('occurrence-disposition.csv', 'occurrence-summary.json'):
        source = base / 'private' / name
        if sha(source) != manifests['private']['files'][name]:
            raise ValueError('Occurrence accounting checksum failed')
        shutil.copyfile(source, formal / name)
    display = manifests['public'].get('displayVocabulary')
    if display:
        for name, manifest in manifests.items():
            if manifest.get('displayVocabulary') != display:
                raise ValueError('Conflicting display vocabulary versions')
            source = base / name / display['file']
            if sha(source) != display['sha256'] or sha(source) != manifest['files'][display['file']]:
                raise ValueError('Display vocabulary checksum failed: ' + name)
        shutil.copyfile(base / 'public' / display['file'], formal / display['file'])
        merged['displayVocabulary'] = display
    merged['counts'] = dict(sorted(counts.items()))
    merged['validationBaseline'] = {
        'path': 'config/zh/fact-baseline.json',
        'sha256': sha(fact_baseline.BASELINE),
    }
    merged['files'] = {str(p.relative_to(formal)): sha(p) for p in sorted(formal.rglob('*')) if p.is_file()}
    if manifests['public'].get('zhLocalization'):
        baseline = json.loads(json.dumps(manifests['public']['zhLocalization']))
        baseline['editorial'] = dict(sorted(zh_counts.items()))
        merged['zhLocalization'] = baseline
    (formal / 'manifest.json').write_text(json.dumps(merged, ensure_ascii=False, indent=2) + '\n')
    return merged


def main():
    vocab = zh.load()
    iucn = 'data/interim/iucn/2026-2/clean/'
    zh.validate_vocab(vocab,
                      {r['mddId'] for r in rows(ROOT / 'data/interim/mdd/v2.5/species.csv')},
                      {r['regionCode'] for r in rows(ROOT / 'data/interim/mdd/v2.5/region_distribution.csv')}
                      | {'continent:' + name for name in ('Africa', 'Asia', 'Europe', 'North America', 'South America')},
                      {r['code'] for r in rows(ROOT / (iucn + 'latest_global_habitats.csv'))},
                      {r['code'] for r in rows(ROOT / (iucn + 'latest_global_threats.csv'))})
    if BASE.exists():
        shutil.rmtree(BASE)
    stats = Counter()
    private_stats = Counter()
    species = public_graph(vocab, stats)
    local_graph(species, vocab, private_stats)
    normalize_and_quarantine()
    merged = merge_formal()
    zh.write_coverage_report(BASE)
    shutil.copyfile(Path(__file__).with_name('README-package.md'), BASE / 'README.md')
    print('Built:', BASE)


if __name__ == '__main__':
    main()
