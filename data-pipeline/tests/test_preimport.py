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
from unittest.mock import patch

PREPARE = Path(__file__).resolve().parents[1] / 'scripts/prepare'
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PREPARE))
import build_package
import localization as zh
import run_preimport
from build_package import BASE, boolean, rows, sha, merge_formal
from validate_package import validate, properties
from import_package import chunks, converted
from fact_baseline import canonical
import fact_baseline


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
            ('unresolved_with_name', lambda v: v['species']['entries']['1005995'].update(status='unresolved', nameZh='虚构名')),
        ]
        for label, mutate in cases:
            with self.subTest(case=label):
                vocab = copy.deepcopy(zh.load())
                mutate(vocab)
                with self.assertRaises(ValueError):
                    zh.validate_vocab(vocab, *keys)

    def test_garleppi_project_translation_and_provenance(self):
        vocab = zh.load()
        entry = vocab['species']['entries']['1005995']
        self.assertEqual(entry['status'], 'accepted')
        self.assertEqual(zh.accepted(vocab, 'species', '1005995'), '北方潘帕斯猫')
        self.assertEqual(entry['method'], '项目译名')
        self.assertIn('非统一规范中文名', entry['note'])
        self.assertIn('panthera.org/', entry['sourceUrl'])
        species = {r['id']: json.loads(r['propertiesJson'])
                   for r in rows(BASE / 'formal/nodes/Species.csv')}
        self.assertEqual(species['mdd:1005995']['nameZh'], '北方潘帕斯猫')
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


class DisplayVocabularyTests(unittest.TestCase):
    """Regression checks for code/title display mappings measured on real data."""

    @classmethod
    def setUpClass(cls):
        cls.vocab = zh.load()
        cls.basis = set()
        cls.issues = set()
        cls.multi_issue_record = None
        for label, props in zh.iter_properties(BASE / 'formal', 'nodes'):
            if label != 'Occurrence':
                continue
            cls.basis.add(props.get('basisOfRecord'))
            cls.issues.update(str(c) for c in (props.get('issues') or []))
            codes = props.get('issues') or []
            if len(codes) > 1 and cls.multi_issue_record is None:
                cls.multi_issue_record = codes

    def test_all_seven_basis_of_record_values_are_translated(self):
        self.assertEqual(len(self.basis), 7)
        for code in sorted(self.basis):
            with self.subTest(code=code):
                self.assertTrue(zh.has_han(zh.resolve_enum(self.vocab, 'basisOfRecord', code)))
        citation = zh.resolve_enum(self.vocab, 'basisOfRecord', 'MATERIAL_CITATION')
        self.assertIn('文献', citation)
        self.assertNotIn('野外', zh.resolve_enum(self.vocab, 'basisOfRecord', 'OCCURRENCE'))
        self.assertNotIn('野外', zh.resolve_enum(self.vocab, 'basisOfRecord', 'MATERIAL_SAMPLE'))

    def test_all_actual_issue_codes_resolve_and_none_are_dropped(self):
        self.assertEqual(len(self.issues), 36)
        gaps = []
        for code in sorted(self.issues):
            resolved = zh.resolve_enum(self.vocab, 'issues', code, gaps=gaps)
            self.assertTrue(zh.has_han(resolved), code)
        self.assertEqual(gaps, [])
        self.assertEqual(zh.resolve_enum(self.vocab, 'issues', 'COORDINATE_ROUNDED'), '坐标已取整（五位小数）')

    def test_multi_value_issue_list_keeps_every_code(self):
        self.assertIsNotNone(self.multi_issue_record)
        resolved = zh.resolve_issues(self.vocab, self.multi_issue_record)
        self.assertEqual(len(resolved), len(self.multi_issue_record))
        self.assertEqual([i['code'] for i in resolved], self.multi_issue_record)
        self.assertTrue(all(i['mapped'] for i in resolved))

    def test_scope_and_other_homonyms_are_context_resolved(self):
        terms = self.vocab['display-terms']
        self.assertIsNone(zh.enum_group_for(self.vocab, 'scope'))
        self.assertEqual(zh.enum_group_for(self.vocab, 'scope', entity='Assessment'), 'assessmentScope')
        self.assertEqual(zh.enum_group_for(self.vocab, 'scope', relation='IDENTIFIES_THREAT'), 'threatScope')
        self.assertEqual(zh.resolve_enum(self.vocab, 'assessmentScope', 'global'), '全球')
        self.assertEqual(zh.resolve_enum(self.vocab, 'threatScope', 'Whole (>90%)'), '几乎全部（>90%）')
        self.assertNotEqual(zh.resolve_field_title(self.vocab, 'scope', entity='Assessment'),
                            zh.resolve_field_title(self.vocab, 'scope', relation='IDENTIFIES_THREAT'))
        self.assertNotEqual(zh.resolve_field_title(self.vocab, 'name', entity='Region'),
                            zh.resolve_field_title(self.vocab, 'name', entity='Source'))
        self.assertIn('status', terms['ambiguousFields'])

    def test_unknown_code_falls_back_and_missing_stays_missing(self):
        gaps = []
        self.assertEqual(zh.resolve_enum(self.vocab, 'basisOfRecord', 'NOT_A_GBIF_CODE', gaps=gaps), 'NOT_A_GBIF_CODE')
        self.assertEqual(len(gaps), 1)
        self.assertEqual(gaps[0]['reason'], 'unmapped_value')
        self.assertIsNone(zh.resolve_enum(self.vocab, 'basisOfRecord', None, gaps=gaps))
        self.assertEqual(len(gaps), 1)
        self.assertEqual(zh.resolve_enum(self.vocab, 'populationTrend', 'Unknown'), '未知')
        self.assertIsNone(zh.resolve_enum(self.vocab, 'populationTrend', ''))
        self.assertEqual(zh.resolve_issues(self.vocab, ['UNSEEN_CODE', 'COORDINATE_ROUNDED'])[0]['code'], 'UNSEEN_CODE')
        self.assertIsNone(zh.resolve_issues(self.vocab, None))

    def test_presence_qualifier_is_not_promoted_to_native_distribution(self):
        reported = zh.resolve_enum(self.vocab, 'presenceQualifier', 'reported')
        uncertain = zh.resolve_enum(self.vocab, 'presenceQualifier', 'uncertain')
        self.assertEqual(reported, '来源报告分布')
        self.assertNotIn('原生', reported)
        self.assertNotIn('确认', reported)
        self.assertIn('不确定', uncertain)
        relations = list(rows(BASE / 'formal/relationships/REPORTED_IN.csv'))
        self.assertEqual(Counter(json.loads(r['propertiesJson'])['presenceQualifier'] for r in relations),
                         Counter({'reported': 751, 'uncertain': 68}))

    def test_fact_baseline_and_display_side_table_are_registered(self):
        self.assertEqual(fact_baseline.validate(BASE / 'formal'), 26)
        manifest = json.loads((BASE / 'formal/manifest.json').read_text())
        display = manifest['displayVocabulary']
        self.assertEqual(display['version'], zh.VERSION)
        self.assertEqual(sha(BASE / 'formal' / display['file']), display['sha256'])
        content = (BASE / 'formal' / display['file']).read_text(encoding='utf-8').strip()
        self.assertEqual(content, zh.js(zh.export_display_vocabulary(self.vocab)))
        self.assertEqual(manifest['dependencies'], [])

    def test_standalone_export_resolves_every_observed_enum_value(self):
        display = json.loads((BASE / 'formal/display-vocabulary.json').read_text(encoding='utf-8'))
        observed = zh.observed_enum_values(self.vocab, BASE / 'formal')
        self.assertEqual(len(observed), 23)
        for group, info in observed.items():
            for raw in info['values']:
                with self.subTest(group=group, raw=raw):
                    self.assertEqual(zh.resolve_display_enum(display, group, raw),
                                     zh.resolve_enum(self.vocab, group, raw))
        self.assertEqual(zh.resolve_display_enum(display, 'populationTrend', 'Decreasing'), '减少')
        self.assertEqual(zh.resolve_display_enum(display, 'populationTrend', 'Unknown'), '未知')
        self.assertIsNone(zh.resolve_display_enum(display, 'populationTrend', None))
        self.assertEqual(zh.resolve_display_enum(display, 'issues', 'NEW_CODE'), 'NEW_CODE')

    def test_reproducibility_mismatch_fails_before_acceptance(self):
        with patch.object(run_preimport.sys, 'argv', ['run_preimport.py', '--from-interim', '--record-reproducibility']), \
             patch.object(run_preimport.subprocess, 'run'), \
             patch.object(run_preimport.zh, 'reproducibility_fingerprint', side_effect=['first', 'second']), \
             patch.object(run_preimport.zh, 'write_reproducibility_report', return_value={
                 'identical': False, 'firstBuildSha256': 'first'}), \
             patch.object(run_preimport, 'write_acceptance') as accept:
            with self.assertRaisesRegex(RuntimeError, 'different fingerprints'):
                run_preimport.main()
            accept.assert_not_called()


if __name__ == '__main__':
    unittest.main()
