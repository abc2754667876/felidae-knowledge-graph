"""Regression checks exercise failures after CSV serialization, not just helpers."""
import copy
import csv
import importlib.util
import json
import shutil
import sys
import tempfile
import unittest
from collections import Counter
from pathlib import Path

PREPARE = Path(__file__).resolve().parents[1] / 'scripts/prepare'
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PREPARE))
import build_package
import localization as zh
from build_package import BASE, boolean, rows, sha, merge_formal
from validate_package import validate, properties
from import_package import chunks, converted
from fact_baseline import canonical


def vocabulary_keys():
    def read(relative):
        with (ROOT / relative).open(encoding='utf-8-sig', newline='') as f:
            return list(csv.DictReader(f))
    interim = 'data/interim/'
    iucn = interim + 'iucn/2026-2/clean/'
    return ({r['mddId'] for r in read(interim + 'mdd/v2.5/species.csv')},
            {r['regionCode'] for r in read(interim + 'mdd/v2.5/region_distribution.csv')}
            | {'continent:' + n for n in ('Africa', 'Asia', 'Europe', 'North America', 'South America')},
            {r['code'] for r in read(iucn + 'latest_global_habitats.csv')},
            {r['code'] for r in read(iucn + 'latest_global_threats.csv')})


class PreimportTests(unittest.TestCase):
    def merge_fixture(self, base):
        for name, mid in [('public', 'one'), ('private', 'two')]:
            folder = base / name
            (folder / 'nodes').mkdir(parents=True)
            (folder / 'relationships').mkdir()
            file = folder / 'nodes/Species.csv'
            with file.open('w', newline='') as f:
                w = csv.writer(f); w.writerow(['id', 'labels', 'propertiesJson'])
                w.writerow([mid, 'Entity;Taxon;Species', json.dumps({'rawValue': 'line1\nline2'})])
            files = {'nodes/Species.csv': sha(file)}
            if name == 'private':
                for filename in ('occurrence-disposition.csv', 'occurrence-summary.json'):
                    path = folder / filename; path.write_text('sample\n')
                    files[filename] = sha(path)
                (folder / 'review').mkdir()
                (folder / 'review/candidate.csv').write_text('excluded\n')
            m = dict(dependencies=['../public'] if name == 'private' else [],
                     counts={'nodes/Species': 1}, inputs={}, files=files,
                     temporalTypes={}, pointTypes=[])
            (folder / 'manifest.json').write_text(json.dumps(m))

    def test_formal_merge_keeps_multiline_records_and_excludes_review(self):
        with tempfile.TemporaryDirectory() as td:
            base = Path(td); self.merge_fixture(base)
            manifest = merge_formal(base)
            self.assertEqual(manifest['dependencies'], [])
            self.assertEqual(manifest['counts'], {'nodes/Species': 2})
            self.assertFalse((base / 'formal/review').exists())
            shutil.rmtree(base / 'public'); shutil.rmtree(base / 'private')
            data = list(rows(base / 'formal/nodes/Species.csv'))
            self.assertEqual([r['id'] for r in data], ['one', 'two'])
            self.assertEqual(json.loads(data[1]['propertiesJson'])['rawValue'], 'line1\nline2')
            for filename, checksum in manifest['files'].items():
                self.assertEqual(sha(base / 'formal' / filename), checksum)

    def test_formal_merge_rejects_changed_source_package(self):
        with tempfile.TemporaryDirectory() as td:
            base = Path(td); self.merge_fixture(base)
            (base / 'private/nodes/Species.csv').write_text('corrupted\n')
            with self.assertRaisesRegex(ValueError, 'checksum failed'):
                merge_formal(base)

    def test_real_public_package(self):
        self.assertTrue(validate(BASE / 'public', write_report=False)['passed'])

    def test_strict_types(self):
        for value in ['true', '', 'NA', '2']:
            with self.assertRaises(ValueError):
                boolean(value)
        for p in [{'isPublic': 'false'}, {'valueNumber': float('nan')}, {'location': [190., 20.]}, {'eventDate': '2026-02-30'}, {'retrievedAt': '2026-12-06T00:00:00'}]:
            with self.assertRaises(ValueError):
                properties(p)

    def test_tampered_serialization_rejected(self):
        for mode in ('checksum', 'endpoint', 'duplicate', 'unselected', 'cycle', 'rights'):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as td:
                package = Path(td) / 'public'; shutil.copytree(BASE / 'public', package)
                if mode in ('endpoint', 'cycle'):
                    file = package / 'relationships/CHILD_OF.csv'
                elif mode == 'unselected':
                    file = package / 'nodes/Statement.csv'
                else:
                    file = package / 'nodes/Species.csv'
                data = list(rows(file)); fields = list(data[0])
                if mode == 'endpoint':
                    data[0]['targetId'] = 'missing:node'
                elif mode == 'cycle':
                    data[0]['targetId'] = data[0]['sourceId']
                elif mode == 'duplicate':
                    data[1]['id'] = data[0]['id']
                elif mode == 'unselected':
                    for r in data:
                        p = json.loads(r['propertiesJson'])
                        if p['predicate'] == 'CHILD_OF':
                            p['isSelected'] = False; r['propertiesJson'] = json.dumps(p); break
                elif mode == 'rights':
                    p = json.loads(data[0]['propertiesJson']); p['rightsStatus'] = 'restricted'; data[0]['propertiesJson'] = json.dumps(p)
                else:
                    data[0]['id'] += '-changed'
                with file.open('w', newline='') as f:
                    w = csv.DictWriter(f, fieldnames=fields); w.writeheader(); w.writerows(data)
                if mode != 'checksum':
                    mp = package / 'manifest.json'; m = json.loads(mp.read_text())
                    m['files'][str(file.relative_to(package))] = sha(file)
                    mp.write_text(json.dumps(m))
                with self.assertRaises(Exception):
                    validate(package, write_report=False)

    def test_importer_temporal_conversion_and_bounded_batches(self):
        m = json.loads((BASE / 'public/manifest.json').read_text())
        p = converted({'isDomestic': False, 'createdAt': '2026-12-06T00:00:00+08:00'}, m)
        self.assertIs(p['isDomestic'], False)
        self.assertIsNotNone(p['createdAt'].tzinfo)
        self.assertEqual([len(x) for x in chunks(iter(range(1001)))], [500, 500, 1])

    def test_bad_candidates_and_stale_ids_are_rejected(self):
        keys = vocabulary_keys()
        zh.validate_vocab(zh.load(), *keys)  # baseline must be clean
        cases = [
            ('rank_word', lambda v: v['species']['entries']['1005981'].update(nameZh='狞猫属')),
            ('latin_name', lambda v: v['species']['entries']['1005985'].update(nameZh='Felis catus')),
            ('not_chinese', lambda v: v['habitats']['entries']['1_1'].update(nameZh='Boreal Forest')),
            ('stale_id', lambda v: v['species']['entries'].__setitem__('9999999', dict(
                scientificName='Fake felidae', nameZh='假猫', status='accepted', method='项目翻译',
                basis='test', sourceUrl='https://example.org', note='test'))),
            ('unresolved_with_name', lambda v: v['species']['entries']['1005995'].update(nameZh='虚构名')),
        ]
        for label, mutate in cases:
            with self.subTest(case=label):
                vocab = copy.deepcopy(zh.load())
                mutate(vocab)
                with self.assertRaises(ValueError):
                    zh.validate_vocab(vocab, *keys)

    def test_missing_chinese_name_falls_back_without_fabrication(self):
        vocab = zh.load()
        entry = vocab['species']['entries']['1005995']
        self.assertEqual(entry['status'], 'unresolved')
        self.assertIsNone(zh.accepted(vocab, 'species', '1005995'))
        species = {r['id']: json.loads(r['propertiesJson'])
                   for r in rows(BASE / 'formal/nodes/Species.csv')}
        self.assertNotIn('nameZh', species['mdd:1005995'])
        self.assertEqual(species['mdd:1005995']['scientificName'], 'Leopardus garleppi')
        self.assertEqual(species['mdd:1006023']['nameZh'], '虎')

    def test_enum_display_preserves_fact_key_and_is_verified(self):
        result = validate(BASE / 'formal', write_report=False)
        self.assertTrue(result['passed'])
        self.assertIn('original_fact_baseline_482939_nodes_969095_relationships', result['checks'])
        self.assertTrue(any(c.startswith('original_fact_content_') for c in result['checks']))
        self.assertIn('editorial_layer_independent_counts', result['checks'])
        vocab = zh.load()
        self.assertEqual(zh.accepted_enum(vocab, 'populationTrend', 'Unknown'), '未知')
        self.assertIsNone(zh.accepted_enum(vocab, 'populationTrend', ''))
        example = next(r for r in rows(BASE / 'formal/relationships/OCCUPIES.csv')
                       if json.loads(r['propertiesJson']).get('suitabilityZh'))
        prop = json.loads(example['propertiesJson'])
        context = {k: v for k, v in prop.items()
                   if k not in ('factKey', 'statementIds', 'taxonomyVersion', 'updatedAt')
                   and not k.endswith('Zh')}
        self.assertEqual(example['factKey'],
                         build_package.digest(example['sourceId'], 'OCCUPIES', example['targetId'], context))

    def test_fact_fingerprint_preserves_original_values(self):
        row = dict(id='mdd:example', labels='Entity;Taxon;Species',
                   propertiesJson=json.dumps(dict(scientificName='Panthera tigris',
                                                   nameZh='虎', isDomestic=False)))
        original = canonical(row, 'Species', 'nodes')
        self.assertEqual(original[2], dict(scientificName='Panthera tigris', isDomestic=False))
        changed = dict(row, propertiesJson=json.dumps(dict(scientificName='Panthera leo', nameZh='虎', isDomestic=False)))
        self.assertNotEqual(canonical(changed, 'Species', 'nodes'), original)

    def test_threat_parent_context_and_name_sources(self):
        vocab = zh.load()
        threats = vocab['threats']['entries']
        for code in ('5_3_1', '5_3_2', '5_3_3', '5_3_4'):
            self.assertNotIn('猎捕', threats[code]['nameZh'])
            self.assertTrue(any(word in threats[code]['nameZh'] for word in ('木材', '伐木')))
        for code in ('5_4_2', '5_4_3', '5_4_4'):
            self.assertIn('水生资源', threats[code]['nameZh'])
        species = vocab['species']['entries']
        self.assertIn('inaturalist.org/zh-CN/taxa/1431009', species['1006000']['sourceUrl'])
        self.assertIn('edgepedia.org/zh/leopardus', species['1006848']['sourceUrl'])
        self.assertEqual(vocab['display-terms']['fallbackPolicy']['nameZhSpecies'],
                         ['nameEn', 'scientificName'])

    def test_repeated_localization_builds_are_stable(self):
        vocab = zh.load()
        with tempfile.TemporaryDirectory() as td:
            original = build_package.BASE
            build_package.BASE = Path(td)
            try:
                manifests = []
                for _ in range(2):
                    g = build_package.Graph('public')
                    stats = Counter()
                    zh.register_release(g, vocab)
                    props = zh.apply_name(g, 'mdd:1006023', dict(scientificName='Panthera tigris'),
                                          vocab, 'species', '1006023', stats)
                    g.extra['zhLocalization'] = zh.summary(vocab, dict(stats))
                    manifest = g.finish()
                    manifests.append((manifest, props))
                self.assertEqual(manifests[0], manifests[1])
                self.assertEqual(manifests[0][1]['nameZh'], '虎')
            finally:
                build_package.BASE = original

    def test_chinese_csv_roundtrip_with_quotes(self):
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / 'zh.csv'
            value = '虎，"百兽之王"\n第二行'
            with path.open('w', encoding='utf-8', newline='') as f:
                w = csv.DictWriter(f, fieldnames=['id', 'propertiesJson'], lineterminator='\n')
                w.writeheader()
                w.writerow(dict(id='mdd:1006023', propertiesJson=json.dumps(dict(nameZh=value), ensure_ascii=False)))
            data = list(rows(path))
            self.assertEqual(json.loads(data[0]['propertiesJson'])['nameZh'], value)
            self.assertTrue(zh.has_han(value))


if __name__ == '__main__':
    unittest.main()
