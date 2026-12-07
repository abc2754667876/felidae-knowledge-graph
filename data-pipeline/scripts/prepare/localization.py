"""Chinese display vocabulary: loading, validation and editorial provenance.

This module is the only place that turns config/zh/*.json into graph properties.
It never changes MDD/GBIF/IUCN source facts: every translated display value gets
its own SourceRecord and Statement under a separate editorial release.
"""
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
VOCAB_DIR = ROOT / 'config/zh'
ZH_SOURCE = 'source:localization'
ZH_RELEASE = 'localization:zh-v2'
VERSION = 'zh-v2'
FILES = ('species.json', 'higher-taxa.json', 'regions.json', 'habitats.json',
         'threats.json', 'enums.json', 'display-terms.json')
CATEGORIES = {'species': 'species.json', 'higherTaxa': 'higher-taxa.json',
              'regions': 'regions.json', 'habitats': 'habitats.json',
              'threats': 'threats.json'}
HAN = re.compile(r'[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]')
RANK_WORDS = ('属', '科', '亚科', '种')
METHODS = {'来源名称（人工校订）', '人工校订（Wikidata 别名）', '人工校订（中文资料）',
           '人工校订（来源别名或中文资料）', '人工校订（中文科普资料）', '项目翻译',
           '项目译名', '项目译名（动物学通行译名）', '项目译名（ISO/CLDR 中文地理名称）',
           '项目译名（大洲通行中文名）', '项目译名（展示词表）', '项目翻译（按 IUCN 分类代码逐条翻译）',
           '项目翻译（IUCN 种群趋势代码）', '既有项目映射（复用）',
           '项目翻译（IUCN 栖息地重要性选项）', '项目翻译（IUCN 栖息地季节性选项）',
           '项目翻译（IUCN 威胁时间选项）', '项目翻译（IUCN 威胁范围选项）', '未采用'}


def js(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)


def digest(*parts):
    return hashlib.sha256(js(parts).encode()).hexdigest()


def sha(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as f:
        for block in iter(lambda: f.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def has_han(value):
    return isinstance(value, str) and bool(HAN.search(value))


def file_checksums():
    return {name: sha(VOCAB_DIR / name) for name in FILES}


def fingerprint():
    return hashlib.sha256(js([(name, sha(VOCAB_DIR / name)) for name in FILES]).encode()).hexdigest()


def load():
    vocab = {}
    for name in FILES:
        vocab[Path(name).stem] = json.loads((VOCAB_DIR / name).read_text(encoding='utf-8'))
    return vocab


def _entries(vocab, category):
    return vocab[Path(CATEGORIES[category]).stem]['entries']


def accepted(vocab, category, key, attribute='nameZh'):
    """Return a reviewed Chinese value, or None; never a Latin/English fallback."""
    entry = _entries(vocab, category).get(str(key))
    if not entry or entry.get('status') != 'accepted':
        return None
    value = entry.get(attribute)
    return value if has_han(value) else None


def meta(vocab, category, key):
    return _entries(vocab, category).get(str(key), {})


def validate_vocab(vocab, species_ids, region_codes, habitat_codes, threat_codes):
    """Fail fast on stale IDs, bad mappings or non-Chinese accepted values."""
    problems = []
    actual = {'species': set(species_ids), 'regions': set(region_codes),
              'habitats': set(habitat_codes), 'threats': set(threat_codes)}
    for category, keys in actual.items():
        entries = _entries(vocab, category)
        if set(entries) != keys:
            problems.append(f'{category}: key mismatch missing={sorted(keys - set(entries))[:5]} extra={sorted(set(entries) - keys)[:5]}')
        for key, entry in entries.items():
            if entry.get('status') not in ('accepted', 'unresolved'):
                problems.append(f'{category}:{key}: invalid status')
            value = entry.get('nameZh')
            if entry['status'] == 'accepted' and not has_han(value):
                problems.append(f'{category}:{key}: accepted without Chinese characters')
            if entry['status'] == 'unresolved' and value:
                problems.append(f'{category}:{key}: unresolved entry has nameZh')
            if entry.get('method') not in METHODS:
                problems.append(f'{category}:{key}: unknown adoption method {entry.get("method")!r}')
            if not entry.get('basis') or not entry.get('sourceUrl'):
                problems.append(f'{category}:{key}: missing basis or source link')
    higher = vocab['higher-taxa']['entries']
    if set(higher) != {'family:Felidae', 'subfamily:Felinae', 'subfamily:Pantherinae'} | {
            f'genus:{g}' for g in ('Acinonyx', 'Caracal', 'Catopuma', 'Felis', 'Herpailurus', 'Leopardus',
                                  'Leptailurus', 'Lynx', 'Neofelis', 'Otocolobus', 'Panthera', 'Pardofelis',
                                  'Prionailurus', 'Puma')}:
        problems.append('higherTaxa: unexpected keys')
    for key, entry in higher.items():
        if not has_han(entry.get('nameZh')) or not entry['nameZh'].endswith(('科', '亚科', '属')):
            problems.append(f'higherTaxa:{key}: rank word missing')
    for key, entry in vocab['species']['entries'].items():
        if entry['status'] == 'accepted':
            if any(word in entry['nameZh'] for word in ('属', '亚科')):
                problems.append(f'species:{key}: rank word on species {entry["nameZh"]}')
            if entry['nameZh'] == entry.get('scientificName') or entry['nameZh'] == entry.get('nameEn'):
                problems.append(f'species:{key}: Latin/English name used as Chinese')
    for name, group in vocab['enums']['groups'].items():
        for key, entry in group['entries'].items():
            if not has_han(entry.get('nameZh')):
                problems.append(f'enums:{name}:{key}: not Chinese')
    for section in ('relations', 'fields'):
        for key, entry in vocab['display-terms'][section].items():
            if not has_han(entry.get('nameZh')):
                problems.append(f'display-terms:{section}:{key}: not Chinese')
    if problems:
        raise ValueError('Vocabulary validation failed: ' + '; '.join(problems[:20]))


def expected_zh(label, props, vocab, node_id=None):
    """Chinese display properties required for one serialized entity."""
    props = props or {}
    wanted = {}
    if label == 'Species':
        mid = (node_id or props['id']).removeprefix('mdd:')
        zh = accepted(vocab, 'species', mid)
        if zh:
            wanted['nameZh'] = zh
    elif label in ('Family', 'Subfamily', 'Genus'):
        key = (node_id or props['id']).removeprefix('mdd:2.5:')
        zh = accepted(vocab, 'higherTaxa', key)
        if zh:
            wanted['nameZh'] = zh
    elif label == 'Region':
        node_id = node_id or props['id']
        code = node_id if node_id.startswith('continent:') else (
            'XK' if node_id.startswith('cldr:') else node_id.removeprefix('iso3166:'))
        zh = accepted(vocab, 'regions', code)
        if zh:
            wanted['nameZh'] = zh
    elif label in ('Habitat', 'Threat'):
        category = label.lower() + 's'
        zh = accepted(vocab, category, props.get('code'))
        if zh:
            wanted['nameZh'] = zh
    elif label == 'ConservationStatus':
        zh = accepted_enum(vocab, 'conservationStatus', props.get('code'))
        if zh:
            wanted['nameZh'] = zh
    elif label == 'Assessment':
        zh = accepted_enum(vocab, 'populationTrend', props.get('populationTrend'))
        if zh:
            wanted['populationTrendZh'] = zh
    return wanted


def accepted_enum(vocab, group, value):
    if value is None:
        return None
    entries = vocab['enums']['groups'][group]['entries']
    for entry in entries.values():
        key_field = vocab['enums']['groups'][group]['keyField']
        if str(entry.get(key_field)) == str(value) and entry.get('status') == 'accepted':
            return entry['nameZh'] if has_han(entry['nameZh']) else None
    return None


def register_release(g, vocab):
    """Create the editorial source/release and one source record per vocabulary file."""
    g.node('Source', ZH_SOURCE, unique=True, name='项目中文展示词表（编辑／翻译层）',
           homepage='config/zh/', sourceKind='editorial', layer='editorial')
    g.node('DatasetRelease', ZH_RELEASE, unique=True, version=VERSION, license='project-authored',
           rightsStatus='approved', retrievedAt=g.retrievals.get('editorial', g.stamp),
           downloadUrl='config/zh/', checksum=fingerprint(), citation='课程展示层中文词表（非来源机构数据）',
           layer='editorial')
    g.edge('FROM_SOURCE', ZH_RELEASE, ZH_SOURCE)
    for name, checksum in sorted(file_checksums().items()):
        rid = 'zh:record:file:' + digest('vocabulary-file', name)
        g.node('SourceRecord', rid, recordKey='zh:file:' + name, locator='config/zh/' + name,
               rawUri='config/zh/' + name, checksum=checksum, retrievedAt=g.retrievals.get('editorial', g.stamp),
               rightsStatus='approved', layer='editorial', sourceKind='vocabulary')
        g.edge('IN_RELEASE', rid, ZH_RELEASE)
        g.edge('INGESTED_IN', rid, g.run)


def vocab_file(category):
    return CATEGORIES.get(category, 'enums.json')


def editorial_record(g, category, key, info):
    rid = 'zh:record:entry:' + digest(category, str(key))
    file = vocab_file(category)
    g.node('SourceRecord', rid, recordKey=f'zh:{category}:{key}',
           locator=f'config/zh/{file}#{key}', rawUri='config/zh/' + file,
           checksum=sha(ROOT / 'config/zh' / file),
           retrievedAt=g.retrievals.get('editorial', g.stamp), rightsStatus='approved', layer='editorial',
           translationMethod=info.get('method', ''), translationBasis=info.get('basis', ''),
           sourceUrl=info.get('sourceUrl', ''), citation=info.get('basis', ''))
    g.edge('IN_RELEASE', rid, ZH_RELEASE)
    g.edge('INGESTED_IN', rid, g.run)
    return rid


def editorial_statement(g, subject, attribute, value, category, key, info, stats, record=None):
    if record is None:
        record = editorial_record(g, category, key, info)
        stats['editorialSourceRecords'] += 1
    sid = 'zh:statement:' + digest(subject, attribute, category, str(key), value)
    predicate = 'display' + attribute[0].upper() + attribute[1:]
    props = dict(predicate=predicate, valueKind='string', valueString=value, reviewStatus='accepted',
                 isSelected=True, extractionMethod='editorial_translation', layer='editorial', isEditorial=True,
                 attribute=attribute, translationMethod=info.get('method', ''),
                 translationBasis=info.get('basis', ''), sourceUrl=info.get('sourceUrl', ''),
                 vocabulary='config/zh/' + vocab_file(category), vocabularyKey=str(key))
    g.node('Statement', sid, **props)
    g.edge('SUBJECT', sid, subject)
    g.edge('SUPPORTED_BY', sid, record)
    stats['editorialStatements'] += 1
    return sid


def apply_name(g, subject, props, vocab, category, key, stats, attribute='nameZh'):
    """Add a reviewed Chinese property and its editorial evidence; return props."""
    value = accepted(vocab, category, key, attribute)
    if not value:
        return props
    editorial_statement(g, subject, attribute, value, category, key, meta(vocab, category, key), stats)
    return dict(props, **{attribute: value})


def apply_enum(g, subject, props, vocab, group, value, attribute, stats, record_cache=None):
    """Add a reviewed enum display property with its own editorial evidence.

    record_cache shares one SourceRecord across repeated uses of the same enum value.
    """
    zh = accepted_enum(vocab, group, value)
    if not zh:
        return props
    definition = vocab['enums']['groups'][group]
    info = next(entry for entry in definition['entries'].values()
                if str(entry.get(definition['keyField'])) == str(value))
    record = None
    if record_cache is not None and str(value) in record_cache:
        record = record_cache[str(value)]
    elif record_cache is not None:
        record = editorial_record(g, group, value, info)
        stats['editorialSourceRecords'] += 1
        record_cache[str(value)] = record
    editorial_statement(g, subject, attribute, zh, group, value, info, stats, record=record)
    return dict(props, **{attribute: zh})


def write_coverage_report(base=None):
    """Summarize actual Chinese coverage in the materialized formal package."""
    base = Path(base) if base else ROOT / 'exports/neo4j-preimport'
    formal = base / 'formal'
    vocab = load()
    manifest = json.loads((formal / 'manifest.json').read_text())
    coverage = {}
    plan = [('species', 'Species', 'nameZh'), ('regions', 'Region', 'nameZh'),
            ('habitats', 'Habitat', 'nameZh'), ('threats', 'Threat', 'nameZh'),
            ('higherTaxa', None, 'nameZh'), ('conservationStatus', 'ConservationStatus', 'nameZh'),
            ('populationTrend', 'Assessment', 'populationTrendZh')]
    for key, label, prop in plan:
        if key == 'higherTaxa':
            files = ('Family.csv', 'Subfamily.csv', 'Genus.csv')
        elif key == 'conservationStatus':
            files = ('ConservationStatus.csv',)
        elif key == 'populationTrend':
            files = ('Assessment.csv',)
        else:
            files = (label + '.csv',)
        import csv as _csv
        records = []
        for file in files:
            with (formal / 'nodes' / file).open(encoding='utf-8', newline='') as f:
                records.extend(json.loads(r['propertiesJson']) for r in _csv.DictReader(f))
        covered = sum(1 for p in records if has_han(p.get(prop)))
        coverage[key] = dict(entityCount=len(records), chineseCount=covered,
                             missingCount=len(records) - covered, displayProperty=prop)
    if coverage['species']['missingCount']:
        missing_ids = set()
        with (formal / 'nodes/Species.csv').open(encoding='utf-8', newline='') as f:
            import csv as _csv
            for r in _csv.DictReader(f):
                if not has_han(json.loads(r['propertiesJson']).get('nameZh')):
                    missing_ids.add(r['id'].removeprefix('mdd:'))
        coverage['species']['missingEntities'] = sorted([
            dict(id=mid, scientificName=vocab['species']['entries'][mid]['scientificName'],
                 reason=vocab['species']['entries'][mid].get('missingReason', ''))
            for mid in missing_ids], key=lambda item: item['id'])
    base_summary = summary(vocab)
    report = dict(version=VERSION, package='formal', release=manifest['release'],
                  vocabularyFingerprint=fingerprint(),
                  coverage=coverage, editorialLayer=manifest['zhLocalization']['editorial'],
                  fallbackPolicy=vocab['display-terms']['fallbackPolicy'],
                  unresolved=[dict(category=c, **item) for c in ('species', 'regions', 'habitats', 'threats')
                              for item in base_summary['categories'][c]['unresolved']],
                  note='Counts are post-localization. Editorial provenance nodes/relationships are reported separately; original biological fact counts are unchanged.')
    (ROOT / 'reports/zh-coverage.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    return report


def summary(vocab, counts=None):
    files = file_checksums()
    categories = {}
    for category in CATEGORIES:
        entries = _entries(vocab, category)
        missing = [dict(key=key, name=entry.get('scientificName') or entry.get('nameEn'),
                        reason=entry.get('missingReason') or entry.get('note', ''))
                   for key, entry in sorted(entries.items()) if entry.get('status') != 'accepted']
        categories[category] = dict(total=len(entries), covered=len(entries) - len(missing),
                                     missing=len(missing), unresolved=missing)
    enums = {name: dict(total=len(group['entries']), covered=len(group['entries']), missing=0)
             for name, group in vocab['enums']['groups'].items()}
    return dict(version=VERSION, vocabularyFingerprint=fingerprint(), vocabularyFiles=files,
                categories=categories, enums=enums,
                displayTerms=dict(relations=len(vocab['display-terms']['relations']),
                                  fields=len(vocab['display-terms']['fields'])),
                editorial=counts or {})
