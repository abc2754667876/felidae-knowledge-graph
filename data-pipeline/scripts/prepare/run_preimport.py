"""One command: rebuild existing cleaning products, package, validate, regression test."""
import argparse
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent


def main():
    p = argparse.ArgumentParser(); p.add_argument('--from-interim', action='store_true', help='Reuse current local cleaned inputs')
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
    for command in commands:
        subprocess.run(command, check=True)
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
                          'displayLocalization': 'zh-v1 accepted with documented unresolved items'},
                  defaultPackage='formal', formalCounts=formal['counts'],
                  zhLocalization=dict(release=formal_manifest['release'],
                                      vocabularyFingerprint=formal_manifest['zhLocalization']['vocabularyFingerprint'],
                                      coverage=coverage.get('coverage', {}),
                                      editorialLayer=formal_manifest['zhLocalization']['editorial'],
                                      unresolved=coverage.get('unresolved', []),
                                      report='reports/zh-coverage.json'),
                  publicCounts=public['counts'], privateCounts=private['counts'],
                  checks={'public': public['checks'], 'private': private['checks'], 'formal': formal['checks']},
                  regressionTestsPassed=True, rebuildFromRaw=rebuild_from_raw,
                  nonAcceptedScope='Scientific concepts, unverified units/context, media and publication permissions retained in private review queue; not approved facts')
    (ROOT / 'reports/preimport-acceptance.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')


if __name__ == '__main__':
    main()
