"""One command: rebuild existing cleaning products, package, validate, regression test."""
import argparse
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import localization as zh


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--from-interim', action='store_true', help='Reuse current local cleaned inputs')
    p.add_argument('--record-reproducibility', action='store_true',
                   help='Run two complete builds and record their fingerprints before validating')
    args = p.parse_args()
    commands = []
    if not args.from_interim:
        sys.path.insert(0, str(ROOT / 'scripts/clean'))
        from run_cleaning import SCRIPTS
        commands.append([sys.executable, str(ROOT / 'scripts/collect/verify.py')])
        commands.extend([sys.executable, str(ROOT / 'scripts/clean' / name)] for name in SCRIPTS)
    commands += [[sys.executable, str(HERE / 'build_package.py')],
                 [sys.executable, str(HERE / 'validate_package.py'), str(ROOT / 'exports/neo4j-preimport/public')],
                 [sys.executable, str(HERE / 'validate_package.py'), str(ROOT / 'exports/neo4j-preimport/private')],
                 [sys.executable, str(HERE / 'validate_package.py'), str(ROOT / 'exports/neo4j-preimport/formal')],
                 [sys.executable, '-m', 'unittest', 'discover', '-s', str(ROOT / 'tests')]]
    fingerprints = []
    for command in commands:
        subprocess.run(command, check=True)
        if args.record_reproducibility and command[1].endswith('build_package.py'):
            fingerprints.append(zh.reproducibility_fingerprint(ROOT / 'exports/neo4j-preimport/formal'))
            if len(fingerprints) == 1:
                subprocess.run([sys.executable, str(HERE / 'build_package.py')], check=True)
                fingerprints.append(zh.reproducibility_fingerprint(ROOT / 'exports/neo4j-preimport/formal'))
    if fingerprints:
        release = json.loads((ROOT / 'exports/neo4j-preimport/formal/manifest.json').read_text())['release']
        report = zh.write_reproducibility_report(fingerprints[0], fingerprints[1], release)
        print('Reproducibility:', report['identical'], report['firstBuildSha256'])
        if not report['identical']:
            raise RuntimeError('Two complete builds produced different fingerprints; acceptance not recorded')
    write_acceptance(not args.from_interim)


def write_acceptance(rebuild_from_raw):
    public = json.loads((ROOT / 'exports/neo4j-preimport/public/quality.json').read_text())
    private = json.loads((ROOT / 'exports/neo4j-preimport/private/quality.json').read_text())
    formal = json.loads((ROOT / 'exports/neo4j-preimport/formal/quality.json').read_text())
    coverage_path = ROOT / 'reports/zh-coverage.json'
    coverage = json.loads(coverage_path.read_text()) if coverage_path.exists() else {}
    formal_manifest = json.loads((ROOT / 'exports/neo4j-preimport/formal/manifest.json').read_text())
    result = dict(status='passed_with_quarantine', formalNeo4jImportExecuted=False,
                  stages={'standardization': 'accepted_scope_complete', 'alignmentAndFusion': 'accepted_scope_complete',
                          'graphConstruction': 'complete', 'qualityValidation': 'passed',
                          'displayLocalization': zh.VERSION + ' accepted with documented unresolved items'},
                  defaultPackage='formal', formalCounts=formal['counts'],
                  zhLocalization=dict(release=formal_manifest['release'],
                                      vocabularyFingerprint=formal_manifest['zhLocalization']['vocabularyFingerprint'],
                                      coverage=coverage.get('coverage', {}),
                                      editorialLayer=formal_manifest['zhLocalization']['editorial'],
                                      unresolved=coverage.get('unresolved', []),
                                      report='reports/zh-coverage.json',
                                      displayVocabulary=formal_manifest.get('displayVocabulary', {}),
                                      enumCoverage=coverage.get('enumCoverage', {}),
                                      fieldTitleCoverage=coverage.get('fieldTitleCoverage', {})),
                  publicCounts=public['counts'], privateCounts=private['counts'],
                  checks={'public': public['checks'], 'private': private['checks'], 'formal': formal['checks']},
                  regressionTestsPassed=True, rebuildFromRaw=rebuild_from_raw,
                  nonAcceptedScope='Scientific concepts, unverified units/context, media and publication permissions retained in private review queue; not approved facts')
    (ROOT / 'reports/preimport-acceptance.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    main()
