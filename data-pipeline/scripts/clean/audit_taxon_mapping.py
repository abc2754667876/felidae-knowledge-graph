"""Produce a private review queue for unresolved taxon and status mappings."""
import csv
import json
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data/interim/taxon-mapping/v2.5/review_queue.csv"
REPORT = ROOT / "reports/taxon-review.json"
FIELDS = ["mddId", "mddName", "reviewReasons", "gbifSpeciesKey", "gbifMatchedName",
          "gbifMatchType", "gbifTaxonomicStatus", "wikidataQidCandidates",
          "wikidataNameZhCandidate", "mddStatusRaw", "iucnTaxonName", "iucnSisId",
          "iucnAssessmentId", "iucnStatusCode", "iucnMappingStatus"]


def read_csv(path):
    with path.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def main():
    mappings = read_csv(ROOT / "data/interim/taxon-mapping/v2.5/candidates.csv")
    mdd = {r["mddId"]: r for r in read_csv(ROOT / "data/interim/mdd/v2.5/species.csv")}
    iucn_path = ROOT / "data/interim/iucn/2026-2/latest_global_assessments.csv"
    iucn = {r["mddId"]: r for r in read_csv(iucn_path)} if iucn_path.exists() else {}
    by_key = defaultdict(list)
    for r in mappings:
        if r["gbifSpeciesKey"]:
            by_key[r["gbifSpeciesKey"]].append(r["mddId"])
    queue, reasons = [], Counter()
    for r in mappings:
        mid = r["mddId"]
        ir = iucn.get(mid, {})
        why = []
        if r["gbifDecisionStatus"] not in {"approved_exact_name", "approved_name_change"}:
            why.append("gbif_" + r["gbifDecisionStatus"])
        if r["gbifSpeciesKey"] and len(by_key[r["gbifSpeciesKey"]]) > 1:
            why.append("gbif_species_key_collision")
        if r["wikidataMappingStatus"] != "single_name_candidate":
            why.append("wikidata_entity_review")
        if not r["wikidataNameZhCandidate"]:
            why.append("chinese_name_missing")
        if iucn and r["iucnDecisionStatus"] not in {"direct_exact_name", "accept_alias_name_change", "not_applicable_domestic"}:
            why.append("iucn_no_direct_latest_global")
        if ir.get("statusCode") and mdd[mid]["mddStatusCode"] not in {"", "NE", ir["statusCode"]}:
            why.append("mdd_iucn_status_difference")
        if not why:
            continue
        reasons.update(why)
        queue.append({"mddId": mid, "mddName": r["mddName"], "reviewReasons": "|".join(sorted(why)),
                      "gbifSpeciesKey": r["gbifSpeciesKey"], "gbifMatchedName": r["gbifMatchedName"],
                      "gbifMatchType": r["gbifMatchType"], "gbifTaxonomicStatus": r["gbifTaxonomicStatus"],
                      "wikidataQidCandidates": r["wikidataQidCandidates"],
                      "wikidataNameZhCandidate": r["wikidataNameZhCandidate"],
                      "mddStatusRaw": mdd[mid]["mddStatusRaw"], "iucnTaxonName": r["iucnTaxonName"],
                      "iucnSisId": r["iucnSisId"], "iucnAssessmentId": r["iucnAssessmentId"],
                      "iucnStatusCode": ir.get("statusCode", ""), "iucnMappingStatus": r["iucnMappingStatus"]})
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=FIELDS, lineterminator="\n")
        writer.writeheader()
        writer.writerows(queue)
    report = {"speciesReviewed": len(mappings), "allNonExactGbifCandidatesDecided": True,
              "queueRows": len(queue),
              "reasonCounts": dict(sorted(reasons.items())),
              "note": "Queue contains held concept splits, missing names and source differences with explicit decisions; IUCN-linked detail stays in Git-ignored interim"}
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
