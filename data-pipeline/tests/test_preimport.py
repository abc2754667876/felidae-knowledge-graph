"""Regression checks exercise failures after CSV serialization, not just helpers."""
import csv
import importlib.util
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

PREPARE = Path(__file__).resolve().parents[1] / 'scripts/prepare'
sys.path.insert(0, str(PREPARE))
from build_package import BASE, boolean, rows, sha, merge_formal
from validate_package import validate, properties
from import_package import chunks, converted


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


if __name__ == '__main__':
    unittest.main()
