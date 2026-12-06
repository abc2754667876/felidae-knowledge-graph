"""Inventory non-name Wikidata claims without publishing media or status facts."""
import csv
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data/interim/wikidata/mdd-v2.5/claim_candidates.csv"
REPORT = ROOT / "reports/wikidata-claims-audit.json"
FIELDS = ["mddId", "mddName", "qid", "property", "statementGuid", "rank", "valueRaw",
          "referenceCount", "reviewStatus", "reason"]
PROPERTIES = {"P18": "media_file_rights_unverified", "P141": "secondary_conservation_status_no_assessment_scope",
              "P171": "parent_taxon_concept_review", "P105": "rank_taxon_concept_review"}


def main():
    with (ROOT / "data/interim/wikidata/mdd-v2.5/name_candidates.csv").open(encoding="utf-8", newline="") as f:
        names = list(csv.DictReader(f))
    entities = json.loads((ROOT / "data/raw/wikidata/mdd-v2.5-match/entities-1.json").read_text())["entities"]
    counts, property_counts = Counter(), Counter()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=FIELDS, lineterminator="\n")
        writer.writeheader()
        for n in names:
            for prop, reason in PROPERTIES.items():
                for claim in entities[n["qid"]].get("claims", {}).get(prop, []):
                    if claim.get("rank") == "deprecated":
                        counts["deprecated_skipped"] += 1
                        continue
                    value = claim.get("mainsnak", {}).get("datavalue", {}).get("value")
                    writer.writerow({"mddId": n["mddId"], "mddName": n["mddName"], "qid": n["qid"],
                                     "property": prop, "statementGuid": claim.get("id", ""),
                                     "rank": claim.get("rank", ""), "valueRaw": json.dumps(value, ensure_ascii=False),
                                     "referenceCount": len(claim.get("references", [])),
                                     "reviewStatus": "review", "reason": reason})
                    property_counts[prop] += 1
    report = {"species": len(names), "candidateClaimsByProperty": dict(sorted(property_counts.items())),
              "deprecatedClaimsSkipped": counts["deprecated_skipped"], "approvedNonNameClaims": 0,
              "note": "Wikidata claims are source candidates; Commons file permissions and assessment context must be checked separately"}
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
