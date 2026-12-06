"""Align an IUCN spelling alias only when MDD explicitly records the name change."""
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / "data/interim/iucn/2026-2"
OUTPUT = BASE / "clean/aligned_latest_global_assessments.csv"
REPORT = ROOT / "reports/iucn-alias-alignment.json"


def main():
    decisions = json.loads((ROOT / "config/taxon-decisions-v2.5.json").read_text())["iucn"]
    with (BASE / "latest_global_assessments.csv").open(encoding="utf-8", newline="") as f:
        original = list(csv.DictReader(f))
    with (ROOT / "data/raw/mdd/v2.5/Felidae_v2.5_unmodified_rows.csv").open(encoding="utf-8", newline="") as f:
        mdd = {r["id"]: r for r in csv.DictReader(f)}
    direct = [r for r in original if r["matchStatus"] == "direct_exact_name"]
    aligned = [dict(r, alignmentBasis="direct_exact_name") for r in direct]
    aliases = []
    for mid, decision in decisions.items():
        if decision["decision"] != "accept_alias_name_change":
            continue
        name = decision["aliasName"]
        if decision["mddNoteContains"] not in mdd[mid]["taxonomyNotes"]:
            raise RuntimeError(f"MDD alias evidence changed: {mid}")
        path = ROOT / "data/raw/iucn/2026-2/alias-candidates" / f"mdd-{mid}-{name.replace(' ', '-')}.json"
        response = json.loads(path.read_text())
        if response["taxon"]["scientific_name"] != name:
            raise RuntimeError(f"IUCN alias taxon mismatch: {mid}")
        latest = {str(x["assessment_id"]): x for x in response["assessments"]
                  if x.get("latest") and any(str(s.get("code")) == "1" for s in x.get("scopes", []))}
        if len(latest) != 1:
            raise RuntimeError(f"Expected one latest global IUCN alias assessment: {mid}")
        aid, item = next(iter(latest.items()))
        detail = json.loads((ROOT / "data/raw/iucn/2026-2/assessments" / f"{aid}.json").read_text())
        if (str(detail["assessment_id"]) != aid or detail["taxon"]["scientific_name"] != name
                or not detail.get("latest") or not any(str(s.get("code")) == "1" for s in detail.get("scopes", []))):
            raise RuntimeError(f"IUCN alias detail mismatch: {mid}")
        row = {"mddId": mid, "mddName": mdd[mid]["sciName"].replace("_", " "), "iucnTaxonName": name,
               "iucnSisId": str(response["taxon"]["sis_id"]), "redListVersion": "2026-2",
               "matchStatus": "approved_alias_name_change", "assessmentId": aid,
               "assessmentDate": detail.get("assessment_date", ""), "yearPublished": detail.get("year_published", ""),
               "statusCode": (detail.get("red_list_category") or {}).get("code", ""),
               "populationTrendCode": (detail.get("population_trend") or {}).get("code", ""),
               "populationTrendEn": ((detail.get("population_trend") or {}).get("description") or {}).get("en", ""),
               "sourceUrl": detail.get("url", ""), "citation": detail.get("citation", ""),
               "alignmentBasis": "MDD taxonomyNotes name change plus IUCN latest global alias"}
        if row["statusCode"] != item["red_list_category_code"]:
            raise RuntimeError(f"IUCN alias status mismatch: {mid}")
        aligned.append(row)
        aliases.append(row)
    if len({r["mddId"] for r in aligned}) != len(aligned) or len({r["assessmentId"] for r in aligned}) != len(aligned):
        raise RuntimeError("Duplicate aligned IUCN assessment")
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(aligned[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(sorted(aligned, key=lambda r: r["mddId"]))
    report = {"directExact": len(direct), "approvedAliasNameChange": len(aliases),
              "alignedLatestGlobal": len(aligned), "remainingWithoutAlignedAssessment": 46 - len(aligned),
              "domesticNotApplicable": 1, "wildWithoutAlignedAssessment": 45 - len(aligned),
              "rightsStatus": "restricted-local; not approved for open export"}
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
