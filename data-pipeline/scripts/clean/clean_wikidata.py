"""Validate Wikidata P225 name claims and extract Chinese-label candidates."""
import csv
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "data/interim/wikidata/mdd-v2.5/name_candidates.csv"
REPORT = ROOT / "reports/wikidata-cleaning.json"
FIELDS = ["mddId", "mddName", "qid", "p225ClaimGuid", "p225ReferenceCount", "entityRevision",
          "nameZhCandidate", "reviewStatus", "reviewReasons"]


def main():
    with (ROOT / "data/interim/taxon-mapping/v2.5/candidates.csv").open(encoding="utf-8", newline="") as f:
        mapping = list(csv.DictReader(f))
    entities = json.loads((ROOT / "data/raw/wikidata/mdd-v2.5-match/entities-1.json").read_text())["entities"]
    rows, counts = [], Counter()
    qids = set()
    for r in mapping:
        qid = r["wikidataQidCandidates"] if r["wikidataMappingStatus"] == "single_name_candidate" else ""
        if not qid or qid in qids or qid not in entities:
            raise RuntimeError(f"Wikidata QID missing or duplicated for {r['mddName']}")
        qids.add(qid)
        entity = entities[qid]
        claims = [c for c in entity.get("claims", {}).get("P225", [])
                  if c.get("rank") != "deprecated" and
                  c.get("mainsnak", {}).get("datavalue", {}).get("value") == r["mddName"]]
        if len(claims) != 1:
            raise RuntimeError(f"Expected one exact P225 claim for {r['mddName']}")
        claim = claims[0]
        zh = entity.get("labels", {}).get("zh", {}).get("value", "").strip()
        reasons = []
        if not zh:
            reasons.append("chinese_label_missing")
        if not claim.get("references"):
            reasons.append("p225_claim_unreferenced")
        counts.update(reasons)
        rows.append({"mddId": r["mddId"], "mddName": r["mddName"], "qid": qid,
                     "p225ClaimGuid": claim.get("id", ""), "p225ReferenceCount": len(claim.get("references", [])),
                     "entityRevision": entity.get("lastrevid", ""), "nameZhCandidate": zh,
                     "reviewStatus": "review", "reviewReasons": "|".join(reasons or ["chinese_name_manual_check"])})
    labels = [r["nameZhCandidate"] for r in rows if r["nameZhCandidate"]]
    if len(labels) != len(set(labels)):
        raise RuntimeError("Duplicate Chinese labels require explicit review")
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=FIELDS, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    report = {"mddSpecies": len(rows), "exactP225Claims": len(rows), "uniqueQids": len(qids),
              "chineseLabelCandidates": len(labels), "missingChineseLabels": counts["chinese_label_missing"],
              "unreferencedP225Claims": counts["p225_claim_unreferenced"], "approvedChineseNames": 0,
              "note": "Exact P225 does not prove identical taxonomic concept; labels remain review candidates"}
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
