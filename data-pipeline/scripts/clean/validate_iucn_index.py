"""Validate the restricted local IUCN index without exporting assessment details."""
import csv
import json
from collections import Counter
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / "data/interim/iucn/2026-2"
CLEAN = BASE / "clean"
REPORT = ROOT / "reports/iucn-index-validation.json"


def read(name):
    with (BASE / name).open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def main():
    assessments = read("latest_global_assessments.csv")
    if len(assessments) != 46 or len({r["mddId"] for r in assessments}) != 46:
        raise RuntimeError("IUCN assessment index must contain exactly one row per MDD species")
    direct = [r for r in assessments if r["matchStatus"] == "direct_exact_name"]
    ids = {r["assessmentId"] for r in direct}
    if len(direct) != 37 or len(ids) != len(direct):
        raise RuntimeError("IUCN direct assessments are missing or duplicated")
    for r in direct:
        if not r["sourceUrl"] or not r["iucnSisId"] or r["statusCode"] not in {"LC", "NT", "VU", "EN", "CR", "EW", "EX", "DD", "NE"}:
            raise RuntimeError("Incomplete IUCN assessment provenance or status")
        if r["assessmentDate"]:
            datetime.fromisoformat(r["assessmentDate"])
    CLEAN.mkdir(parents=True, exist_ok=True)
    children = {}
    for name in ("latest_global_threats.csv", "latest_global_habitats.csv", "latest_global_conservation_actions.csv"):
        rows = read(name)
        if any(r["assessmentId"] not in ids or not r["sourceUrl"] or not r["code"] for r in rows):
            raise RuntimeError(f"Orphaned or incomplete IUCN classification row: {name}")
        signatures = [tuple(sorted(r.items())) for r in rows]
        unique = list(dict(zip(signatures, rows)).values())
        with (CLEAN / name).open("w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
            writer.writeheader()
            writer.writerows(unique)
        children[name] = {"rows": len(rows), "cleanRows": len(unique), "duplicateExactRows": len(rows) - len(unique),
                          "distinctCodes": len({r["code"] for r in rows})}
    report = {"redListVersion": "2026-2", "speciesIndexRows": len(assessments),
              "directLatestGlobalAssessments": len(direct), "withoutDirectAssessment": len(assessments) - len(direct),
              "statusCounts": dict(sorted(Counter(r["statusCode"] for r in direct).items())),
              "children": children, "validation": "passed",
              "note": "The restricted index is structurally valid; name-concept and publication rights review remain separate"}
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
