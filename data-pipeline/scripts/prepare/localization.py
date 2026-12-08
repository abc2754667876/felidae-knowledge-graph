"""Chinese display vocabulary: loading, validation and editorial provenance.

This module is the only place that turns config/zh/*.json into graph properties.
It never changes MDD/GBIF/IUCN source facts: every translated display value gets
its own SourceRecord and Statement under a separate editorial release.
"""
import hashlib
import json
import re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
VOCAB_DIR = ROOT / 'config/zh'
ZH_SOURCE = 'source:localization'
ZH_RELEASE = 'localization:zh-v4'
VERSION = 'zh-v4'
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
           '项目翻译（IUCN 威胁时间选项）', '项目翻译（IUCN 威胁范围选项）',
           '项目翻译（GBIF BasisOfRecord 官方定义）', '项目翻译（GBIF OccurrenceIssue 官方定义）',
           '项目翻译（GBIF occurrenceStatus 枚举）', '项目译名（展示枚举）',
           '项目译名（分类等级）', '项目译名（上下文展示标题）', '未采用'}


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
    for name, data in vocab.items():
        if data.get('version') != VERSION:
            problems.append(f'{name}: stale vocabulary version {data.get("version")!r}')
    groups = vocab['enums']['groups']
    for name, group in groups.items():
        key_field = group.get('keyField', 'valueEn')
        for key, entry in group['entries'].items():
            if not has_han(entry.get('nameZh')):
                problems.append(f'enums:{name}:{key}: not Chinese')
            if not entry.get(key_field):
                problems.append(f'enums:{name}:{key}: missing {key_field}')
            if name in ('basisOfRecord', 'issues') and not entry.get('definitionEn'):
                problems.append(f'enums:{name}:{key}: missing official definition text')
        for context in group.get('contexts', []):
            if groups.get(vocab['display-terms'].get('enumContexts', {}).get(context)) is not group:
                problems.append(f'enums:{name}: context {context} not declared in display-terms.enumContexts')
    terms = vocab['display-terms']
    for section in ('relations', 'fields', 'contextualFields'):
        for key, entry in terms[section].items():
            if not has_han(entry.get('nameZh')):
                problems.append(f'display-terms:{section}:{key}: not Chinese')
    for field, group in {**terms.get('enumFields', {}), **terms.get('enumContexts', {})}.items():
        if group not in groups:
            problems.append(f'display-terms:enum mapping {field} -> unknown group {group}')
    if terms.get('resolutionOrder') != ['关系类型.字段', '节点类型.字段', '字段通用标题', '原始字段名']:
        problems.append('display-terms: resolution order changed')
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


def enum_group_for(vocab, field, entity=None, relation=None):
    """Resolve an ambiguous field name to one enum group using graph context.

    Context takes priority over the generic field mapping. Fields such as
    ``scope`` deliberately have no generic group: Assessment.scope and
    IDENTIFIES_THREAT.scope must not share a context-free translation.
    """
    terms = vocab['display-terms']
    contexts = terms.get('enumContexts', {})
    for key in ((f'{relation}.{field}' if relation else None),
                (f'{entity}.{field}' if entity else None)):
        if key and key in contexts:
            return contexts[key]
    return terms.get('enumFields', {}).get(field)


def resolve_enum(vocab, group, raw, gaps=None, source=None):
    """Return the reviewed Chinese value, or the original code on a gap.

    ``None`` means a genuinely missing value stays missing; it is never
    converted into “未知”. A source value explicitly written as ``Unknown``
    is translated only when that exact code has an accepted entry.
    """
    # Empty string is a missing value, not an unknown code; only an explicit
    # source value such as "Unknown" may be rendered as “未知”.
    if raw is None or raw == '':
        return None
    key = str(raw)
    definition = vocab['enums']['groups'].get(group)
    if not definition:
        if gaps is not None:
            gaps.append(dict(group=group, value=key, reason='unknown_group', source=source))
        return key
    key_field = definition.get('keyField', 'valueEn')
    entry = definition['entries'].get(key)
    if not entry or str(entry.get(key_field, key)) != key:
        entry = next((e for e in definition['entries'].values()
                      if str(e.get(key_field)) == key), None)
    if (entry and entry.get('status') == 'accepted'
            and has_han(entry.get('nameZh'))):
        return entry['nameZh']
    if gaps is not None:
        gaps.append(dict(group=group, value=key, reason='unmapped_value', source=source))
    return key


def resolve_issues(vocab, values, gaps=None, source=None):
    """Resolve every issue code without dropping any, including unknown codes."""
    if values is None:
        return None
    entries = vocab['enums']['groups']['issues']['entries']
    out = []
    for raw in values:
        key = str(raw)
        name = resolve_enum(vocab, 'issues', raw, gaps=gaps, source=source)
        mapped = name != key
        entry = entries.get(key, {}) if mapped else {}
        out.append(dict(code=key, nameZh=name, mapped=mapped,
                        category=entry.get('category') if mapped else None))
    return out


def resolve_field_title(vocab, field, entity=None, relation=None):
    """Contextual title first, then generic title, then the raw field name."""
    terms = vocab['display-terms']
    for key in ((f'{relation}.{field}' if relation else None),
                (f'{entity}.{field}' if entity else None)):
        entry = terms['contextualFields'].get(key) if key else None
        if entry and has_han(entry.get('nameZh')):
            return entry['nameZh']
    entry = terms['fields'].get(field)
    if entry and has_han(entry.get('nameZh')):
        return entry['nameZh']
    return field


def resolve_relation_title(vocab, relation):
    entry = vocab['display-terms']['relations'].get(relation)
    return entry['nameZh'] if entry and has_han(entry.get('nameZh')) else relation


def export_display_vocabulary(vocab=None):
    """Self-contained display vocabulary for the exported package.

    Values and business identifiers are untouched; this file is an additional
    read-only lookup side table, registered in the manifest checksums.
    """
    vocab = vocab or load()
    groups = {}
    for name, definition in sorted(vocab['enums']['groups'].items()):
        groups[name] = dict(
            keyField=definition.get('keyField', 'valueEn'),
            sourceProperty=definition.get('sourceProperty'),
            contexts=sorted(definition.get('contexts', [])),
            listValued=bool(definition.get('listValued')),
            note=definition.get('note', ''),
            entries={key: {field: e[field] for field in
                           (definition.get('keyField', 'valueEn'), 'nameZh', 'definitionEn',
                            'category', 'method', 'basis', 'sourceUrl', 'note')
                           if field in e}
                     for key, e in sorted(definition['entries'].items())
                     if e.get('status') == 'accepted'})
    terms = vocab['display-terms']
    return dict(
        schemaVersion=1, version=VERSION, vocabularyFingerprint=fingerprint(),
        sourceFiles=file_checksums(),
        resolutionOrder=terms['resolutionOrder'], valueResolution=terms['valueResolution'],
        fallbackPolicy=terms['fallbackPolicy'],
        enumGroups=groups,
        fieldTitles=dict(
            generic={k: e['nameZh'] for k, e in sorted(terms['fields'].items())},
            contextual={k: e['nameZh'] for k, e in sorted(terms['contextualFields'].items())},
            relations={k: e['nameZh'] for k, e in sorted(terms['relations'].items())}),
        enumFields=terms['enumFields'], enumContexts=terms['enumContexts'],
        ambiguousFields=terms['ambiguousFields'])


def resolve_display_enum(display, group, raw):
    """Resolve a raw value using only the standalone exported JSON document."""
    if raw is None or raw == '':
        return None
    key = str(raw)
    definition = display['enumGroups'].get(group)
    if not definition:
        return key
    key_field = definition['keyField']
    entry = definition['entries'].get(key)
    if not entry or str(entry.get(key_field)) != key:
        entry = next((item for item in definition['entries'].values()
                      if str(item.get(key_field)) == key), None)
    return entry['nameZh'] if entry and has_han(entry.get('nameZh')) else key


def iter_properties(base, kind):
    import csv
    base = Path(base)
    for path in sorted((base / kind).glob('*.csv')):
        with path.open(encoding='utf-8', newline='') as f:
            for row in csv.DictReader(f):
                yield path.stem, json.loads(row['propertiesJson'])


def observed_enum_values(vocab, base):
    """Collect enum values actually present in the materialized package."""
    observed = {}

    def add(group, context, value, count=1):
        if value is None:
            return
        bucket = observed.setdefault(group, dict(values=Counter(), contexts=set(), records=0))
        bucket['values'][str(value)] += count
        bucket['records'] += count
        bucket['contexts'].add(context)

    for label, props in iter_properties(base, 'nodes'):
        for field, raw in props.items():
            group = enum_group_for(vocab, field, entity=label)
            if not group:
                continue
            if isinstance(raw, list):
                for item in raw:
                    add(group, f'{label}.{field}', item)
            else:
                add(group, f'{label}.{field}', raw)
    for relation, props in iter_properties(base, 'relationships'):
        for field, raw in props.items():
            group = enum_group_for(vocab, field, relation=relation)
            if group and not isinstance(raw, list):
                add(group, f'{relation}.{field}', raw)
    return observed


def field_title_coverage(vocab, base):
    """Report field-title coverage from real node/relationship properties."""
    names = Counter()
    pairs = set()
    for kind in ('nodes', 'relationships'):
        for context, props in iter_properties(base, kind):
            names.update(props.keys())
            pairs.update((context, field) for field in props)
    contextual = vocab['display-terms']['contextualFields']
    generic = vocab['display-terms']['fields']
    by_context, fallback = [], []
    by_generic = set()
    for context, field in sorted(pairs):
        if f'{context}.{field}' in contextual:
            by_context.append(f'{context}.{field}')
        elif field in generic:
            by_generic.add(field)
        else:
            fallback.append(f'{context}.{field}')
    titled_names = {k for k in names if k in generic or any(
        key.endswith('.' + k) for key in contextual)}
    return dict(actualPropertyNames=len(names), titledPropertyNames=len(titled_names),
                untitledPropertyNames=sorted(set(names) - titled_names),
                propertyNameCounts=dict(sorted(names.items())),
                contextualPairs=by_context, genericFallbackFields=sorted(by_generic),
                unresolvedPairs=fallback,
                ambiguousFields=vocab['display-terms']['ambiguousFields'],
                exceptions=[
                    '字段标题中文化不等于翻译字段内容：分类备注正文、模式产地正文、亚种原文、拉丁学名、文献作者与引用原文保持原样。',
                    'scope/status/name/kind/code 等同名字段先按节点或关系上下文选标题，再按通用标题回退；枚举值不做无上下文合并。',
                    '未知字段标题回退原始字段名，不生成新词条，也不影响导出。'])


def enum_coverage(vocab, base):
    """Coverage measured on actual package values, with unused entries listed apart."""
    observed = observed_enum_values(vocab, base)
    result = {}
    for name, definition in sorted(vocab['enums']['groups'].items()):
        seen = observed.get(name)
        values = seen['values'] if seen else Counter()
        coverage = []
        for value, count in sorted(values.items()):
            zh = resolve_enum(vocab, name, value)
            item = dict(value=value, count=count, nameZh=zh, mapped=zh != value)
            entry = definition['entries'].get(value, {})
            for key in ('category', 'definitionEn'):
                if key in entry:
                    item[key] = entry[key]
            coverage.append(item)
        entry_keys = {str(e.get(definition.get('keyField', 'valueEn')))
                      for e in definition['entries'].values()}
        result[name] = dict(
            contexts=sorted(seen['contexts']) if seen else [],
            actualUnique=len(values), coveredUnique=sum(1 for i in coverage if i['mapped']),
            valueOccurrences=sum(values.values()), values=coverage,
            unmapped=[i['value'] for i in coverage if not i['mapped']],
            unusedEntries=sorted(entry_keys - set(values)))
    return result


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
        rid = 'zh:record:file:' + digest(ZH_RELEASE, 'vocabulary-file', name)
        g.node('SourceRecord', rid, recordKey='zh:file:' + name, locator='config/zh/' + name,
               rawUri='config/zh/' + name, checksum=checksum, retrievedAt=g.retrievals.get('editorial', g.stamp),
               rightsStatus='approved', layer='editorial', sourceKind='vocabulary')
        g.edge('IN_RELEASE', rid, ZH_RELEASE)
        g.edge('INGESTED_IN', rid, g.run)


def vocab_file(category):
    return CATEGORIES.get(category, 'enums.json')


def editorial_record(g, category, key, info):
    rid = 'zh:record:entry:' + digest(ZH_RELEASE, category, str(key))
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
    enums = enum_coverage(vocab, formal)
    issue_observations = issue_multi = issue_max = occurrence_total = 0
    for label, props in iter_properties(formal, 'nodes'):
        if label != 'Occurrence':
            continue
        occurrence_total += 1
        codes = props.get('issues')
        if codes is None:
            continue
        issue_observations += 1
        issue_multi += len(codes) > 1
        issue_max = max(issue_max, len(codes))
    enums['issues']['observationsWithIssues'] = issue_observations
    enums['issues']['observationsWithoutIssues'] = occurrence_total - issue_observations
    enums['issues']['multiValueObservations'] = issue_multi
    enums['issues']['maxCodesPerObservation'] = issue_max
    enums['issues']['note'] = ('多值列表逐项解析，原代码全部保留；无标记不等于已证明数据正确；'
                               '本词表不重新判定观测是否合格，也不改变现有筛选结果。')
    report = dict(version=VERSION, package='formal', release=manifest['release'],
                  vocabularyFingerprint=fingerprint(),
                  coverage=coverage, editorialLayer=manifest['zhLocalization']['editorial'],
                  fallbackPolicy=vocab['display-terms']['fallbackPolicy'],
                  enumCoverage=enums,
                  fieldTitleCoverage=field_title_coverage(vocab, formal),
                  displayVocabulary=manifest.get('displayVocabulary', {}),
                  unresolved=[dict(category=c, **item) for c in ('species', 'regions', 'habitats', 'threats')
                              for item in base_summary['categories'][c]['unresolved']],
                  note='Counts are measured on the actual formal package, not on vocabulary entry totals. '
                       'Unused vocabulary entries are listed separately in enumCoverage[*].unusedEntries. '
                       'Editorial provenance is counted apart; original biological facts are unchanged.')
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
    # Declared entries are not coverage: actual usage is measured on the
    # materialized package in reports/zh-coverage.json (enumCoverage).
    enums = {name: dict(declaredEntries=len(group['entries']),
                        actualCoverageReport='reports/zh-coverage.json#enumCoverage')
             for name, group in vocab['enums']['groups'].items()}
    return dict(version=VERSION, vocabularyFingerprint=fingerprint(), vocabularyFiles=files,
                categories=categories, enums=enums,
                displayTerms=dict(relations=len(vocab['display-terms']['relations']),
                                  fields=len(vocab['display-terms']['fields'])),
                editorial=counts or {})


def reproducibility_fingerprint(base):
    """Fingerprint over a fully built package's file checksums and counts."""
    manifest = json.loads((Path(base) / 'manifest.json').read_text(encoding='utf-8'))
    return hashlib.sha256(js(dict(files=manifest['files'], counts=manifest['counts'])).encode()).hexdigest()


def write_reproducibility_report(first, second, release, path=None):
    """Record two real full-build fingerprints and their comparison result."""
    report = dict(
        release=release, manifestFilesAndCountsSha256=first,
        firstBuildSha256=first, secondBuildSha256=second,
        identical=first == second,
        method='两次独立完整 build_package.py 构建；每次构建后对正式包 manifest.files 映射与 counts 的规范化 JSON 取 SHA-256')
    target = Path(path) if path else ROOT / 'reports/zh-reproducibility.json'
    target.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    return report
