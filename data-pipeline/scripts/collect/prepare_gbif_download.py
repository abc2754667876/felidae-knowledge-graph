"""Prepare one citable GBIF bulk download matching the earlier occurrence sample.

No account is required to prepare or validate the request. Submission requires
a GBIF account and is done separately, after reviewing this request.
"""
from __future__ import annotations

import json
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BACKBONE_KEY = "d7dddbf4-2cf0-4f39-9b2a-bb099caae36c"


def main() -> None:
    matches = json.loads((ROOT / "data/raw/gbif/mdd-v2.5-match/responses.json").read_text())
    sample = json.loads((ROOT / "reports/api-collection.json").read_text())
    included, excluded = [], []
    for match in matches:
        mdd_name = match["mddName"]
        mdd_id = match["mddId"]
        response = match["response"]
        if response.get("matchType") == "NONE" or response.get("rank") != "SPECIES" or not response.get("usageKey"):
            excluded.append({"mddId": mdd_id, "mddName": mdd_name, "reason": "GBIF species match unavailable"})
            continue
        key = response.get("acceptedUsageKey") or response["usageKey"]
        included.append({"mddId": mdd_id, "mddName": mdd_name, "taxonKey": str(key),
                         "matchType": response.get("matchType"), "taxonomicStatus": response.get("status"),
                         "matchedName": response.get("scientificName")})
    keys = sorted({row["taxonKey"] for row in included}, key=int)
    if len(included) != 43 or len(keys) != 43:
        raise RuntimeError("Expected 43 distinct matched species keys; review taxonomy changes")
    request = {"sendNotification": True, "format": "SIMPLE_CSV", "checklistKey": BACKBONE_KEY,
               "predicate": {"type": "and", "predicates": [
                   {"type": "in", "key": "TAXON_KEY", "values": keys, "checklistKey": BACKBONE_KEY},
                   {"type": "equals", "key": "HAS_COORDINATE", "value": "true"},
               ]}}
    config = ROOT / "config"
    config.mkdir(exist_ok=True)
    (config / "gbif-download-request.json").write_text(json.dumps(request, indent=2) + "\n")
    website_url = "https://www.gbif.org/occurrence/search?" + urllib.parse.urlencode(
        [("has_coordinate", "true")] + [("taxon_key", key) for key in keys])
    report = {"scope": "All GBIF occurrence records with coordinates for the 43 previously matched backbone taxon keys",
              "taxonomyChecklistKey": BACKBONE_KEY, "included": included, "excluded": excluded,
              "websiteSearchUrl": website_url,
              "previousSearchApiCountSum": sum(row.get("totalApiCount", 0) for row in sample["occurrenceSummary"]),
              "previousCountCaveat": "Dynamic search counts are not a stable completeness target; download metadata controls final count",
              "licenseCaveat": "Record licenses vary; retain datasetKey and license in every row and cite download DOI"}
    out = ROOT / "reports/gbif-download-plan.json"
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"keys": len(keys), "unmatchedMddNames": [x["mddName"] for x in excluded],
                      "previousSearchApiCountSum": report["previousSearchApiCountSum"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
