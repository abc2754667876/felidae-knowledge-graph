"""Hash every original graph row after removing only new display additions.

The frozen baseline was generated from the committed pre-localization builder.
It is intentionally strict for this fixed MDD/IUCN/GBIF snapshot.
"""
import csv
import hashlib
import json
from pathlib import Path

BASELINE = Path(__file__).resolve().parents[2] / 'config/zh/fact-baseline.json'
DISPLAY_NODE_LABELS = {'Species', 'Region', 'Family', 'Subfamily', 'Genus', 'Habitat', 'Threat'}


def canonical(row, label, kind):
    if kind == 'nodes':
        if label == 'ImportRun' or row['id'].startswith(('zh:', 'localization:', 'source:localization')):
            return None
        props = json.loads(row['propertiesJson'])
        if props.get('layer') == 'editorial':
            return None
        if label in DISPLAY_NODE_LABELS:
            props.pop('nameZh', None)
        if label == 'Assessment':
            props.pop('populationTrendZh', None)
        return [row['id'], row['labels'], props]
    if label == 'INGESTED_IN' or any(
            value.startswith(('zh:', 'localization:', 'source:localization'))
            for value in (row['sourceId'], row['targetId'])):
        return None
    props = json.loads(row['propertiesJson'])
    props = {key: value for key, value in props.items() if not key.endswith('Zh')}
    return [row['sourceId'], row['targetId'], row['factKey'], props]


def fingerprint(folder):
    folder = Path(folder)
    result = {}
    for kind in ('nodes', 'relationships'):
        for path in sorted((folder / kind).glob('*.csv')):
            h = hashlib.sha256()
            count = 0
            with path.open(encoding='utf-8', newline='') as source:
                for row in csv.DictReader(source):
                    value = canonical(row, path.stem, kind)
                    if value is None:
                        continue
                    payload = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
                    h.update(payload.encode('utf-8') + b'\n')
                    count += 1
            if count:
                result[f'{kind}/{path.name}'] = {'rows': count, 'sha256': h.hexdigest()}
    return result


def validate(folder):
    expected = json.loads(BASELINE.read_text())['tables']
    actual = fingerprint(folder)
    if actual != expected:
        changed = [key for key in sorted(set(expected) | set(actual)) if expected.get(key) != actual.get(key)]
        raise ValueError('Original fact content changed in: ' + ', '.join(changed))
    return len(actual)
