"""Rebuild and validate every currently implemented cleaning product in order."""
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CLEAN = Path(__file__).resolve().parent
SCRIPTS = ["clean_mdd.py", "clean_mdd_auxiliary.py", "normalize_mdd_regions.py", "build_taxon_mapping.py",
           "audit_taxon_mapping.py", "validate_iucn_index.py", "align_iucn_alias.py",
           "project_conservation_status.py", "clean_wikidata.py", "audit_wikidata_claims.py", "clean_gbif_occurrences.py",
           "audit_gbif_collisions.py", "audit_gbif_release.py", "clean_globi.py",
           "clean_traits.py", "inventory_trait_fields.py", "build_core_release.py", "audit_cleaning_completion.py"]


def main():
    if not (ROOT / "data/raw/iucn/2026-2").is_dir():
        raise SystemExit("Full local rebuild needs the Git-ignored IUCN 2026-2 snapshot")
    subprocess.run([sys.executable, str(ROOT / "scripts/collect/verify.py")], check=True)
    for name in SCRIPTS:
        print(f"Running {name}", flush=True)
        subprocess.run([sys.executable, str(CLEAN / name)], check=True)
    subprocess.run([sys.executable, "-m", "unittest", "discover", "-s", str(ROOT / "tests")], check=True)
    summary = json.loads((ROOT / "reports/cleaning-completion.json").read_text())
    print(json.dumps({"coreMddReleaseReady": summary["coreMddReleaseReady"],
                      "overallDataCleaningComplete": summary["overallDataCleaningComplete"]}))


if __name__ == "__main__":
    main()
