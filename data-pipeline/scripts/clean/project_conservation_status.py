"""Choose formal IUCN assessments locally, keeping MDD secondary values distinct."""
import csv
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data/interim/iucn/2026-2/clean/status_projection.csv"
REPORT = ROOT / "reports/conservation-status-projection.json"
FIELDS = ["mddId", "mddName", "projectionClass", "currentStatusCode", "assessmentId",
          "assessedName", "sourceUrl", "mddReportedStatusRaw", "mddReportedStatusCode",
          "mddStatusAsName", "statusConflict", "rightsStatus"]


def read(path):
    with path.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def main():
    species = read(ROOT / "data/interim/mdd/v2.5/species.csv")
    assessments = {r["mddId"]: r for r in read(ROOT / "data/interim/iucn/2026-2/clean/aligned_latest_global_assessments.csv")}
    rows, counts = [], Counter()
    for s in species:
        mid, a = s["mddId"], assessments.get(s["mddId"])
        if a:
            cls = "formal_iucn_global"
        elif s["isDomestic"] == "1":
            cls = "domestic_not_applicable"
        elif s["mddStatusAsName"]:
            cls = "mdd_old_concept_only"
        else:
            cls = "no_aligned_formal_assessment"
        conflict = bool(a and s["mddStatusCode"] not in {"", "NE", a["statusCode"]})
        row = {"mddId": mid, "mddName": s["scientificName"], "projectionClass": cls,
               "currentStatusCode": a["statusCode"] if a else "", "assessmentId": a["assessmentId"] if a else "",
               "assessedName": a["iucnTaxonName"] if a else "", "sourceUrl": a["sourceUrl"] if a else "",
               "mddReportedStatusRaw": s["mddStatusRaw"], "mddReportedStatusCode": s["mddStatusCode"],
               "mddStatusAsName": s["mddStatusAsName"], "statusConflict": "1" if conflict else "0",
               "rightsStatus": "restricted-local" if a else "mdd-cc-by-4.0"}
        rows.append(row)
        counts[cls] += 1
        counts["statusConflicts"] += conflict
    if len(rows) != 46 or counts["formal_iucn_global"] != 38:
        raise RuntimeError("Conservation status projection count changed")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=FIELDS, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    report = {"species": len(rows), "projectionClasses": {k: counts[k] for k in
              ("formal_iucn_global", "domestic_not_applicable", "mdd_old_concept_only", "no_aligned_formal_assessment")},
              "mddVsFormalStatusConflicts": counts["statusConflicts"],
              "publicExportApproved": False,
              "note": "Formal IUCN values take precedence in the restricted local projection; MDD status remains a separate secondary snapshot"}
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
