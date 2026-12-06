"""Collect Wikidata candidates and bounded GBIF raw observations for MDD Felidae.

The GBIF search API cannot provide an unlimited archive. This stores the first
300 API results per matched species and records the total reported count.
"""
from __future__ import annotations

import csv
import json
import sys
import time
import urllib.parse
from pathlib import Path

from collect import RAW, ROOT, fetch, json_snapshot


def species() -> list[dict]:
    path = RAW / "mdd" / "v2.5" / "Felidae_v2.5_unmodified_rows.csv"
    with path.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def main() -> None:
    rows = species()
    log: list[dict] = []
    failures: list[dict] = []
    names = [r["sciName"].replace("_", " ") for r in rows]
    q = "SELECT ?item ?name WHERE { VALUES ?name { " + " ".join(json.dumps(n) for n in names) + " } ?item wdt:P225 ?name. }"
    endpoint = "https://query.wikidata.org/sparql"
    url = endpoint + "?" + urllib.parse.urlencode({"query": q, "format": "json"})
    try:
        result = json.loads(fetch(url))
        json_snapshot(RAW / "wikidata" / "mdd-v2.5-match" / "sparql-results.json", result, url, "CC0", log)
        ids = sorted({b["item"]["value"].rsplit("/", 1)[-1] for b in result["results"]["bindings"]})
        # Capture full claims, ranks, qualifiers and references, not only truthy values.
        for i in range(0, len(ids), 50):
            batch = ids[i:i+50]
            api_url = "https://www.wikidata.org/w/api.php?" + urllib.parse.urlencode({
                "action": "wbgetentities", "ids": "|".join(batch), "props": "info|labels|aliases|claims|sitelinks",
                "languages": "zh|en", "format": "json"})
            entity_json = json.loads(fetch(api_url))
            json_snapshot(RAW / "wikidata" / "mdd-v2.5-match" / f"entities-{i//50+1}.json",
                          entity_json, api_url, "CC0", log)
            time.sleep(0.5)
    except Exception as exc:
        failures.append({"source": "Wikidata", "error": str(exc)})

    matches = []
    for row in rows:
        name = row["sciName"].replace("_", " ")
        url = "https://api.gbif.org/v1/species/match?" + urllib.parse.urlencode({"name": name, "rank": "SPECIES", "strict": "true"})
        try:
            obj = json.loads(fetch(url))
            matches.append({"mddId": row["id"], "mddName": name, "response": obj})
        except Exception as exc:
            failures.append({"source": "GBIF match", "name": name, "error": str(exc)})
        time.sleep(0.1)
    match_url = "https://api.gbif.org/v1/species/match"
    json_snapshot(RAW / "gbif" / "mdd-v2.5-match" / "responses.json", matches, match_url,
                  "GBIF API; individual occurrence licenses vary", log)

    occurrence_summary = []
    for match in matches:
        obj = match["response"]
        name = match["mddName"]
        if obj.get("matchType") == "NONE" or obj.get("rank") != "SPECIES" or not obj.get("usageKey"):
            occurrence_summary.append({"mddName": name, "status": "unmatched"})
            continue
        key = obj.get("acceptedUsageKey") or obj["usageKey"]
        url = "https://api.gbif.org/v1/occurrence/search?" + urllib.parse.urlencode({
            "taxonKey": key, "hasCoordinate": "true", "limit": 300, "offset": 0})
        try:
            result = json.loads(fetch(url))
            json_snapshot(RAW / "gbif" / "occurrence-api-sample" / f"mdd-{match['mddId']}.json",
                          result, url, "Per-record license in response", log)
            occurrence_summary.append({"mddId": match["mddId"], "mddName": name,
                                       "gbifTaxonKey": key, "totalApiCount": result.get("count"),
                                       "sampleCount": len(result.get("results", [])),
                                       "sampleLimit": 300, "offset": 0})
        except Exception as exc:
            failures.append({"source": "GBIF occurrence", "name": name, "error": str(exc)})
        time.sleep(0.1)
    report = ROOT / "reports" / "api-collection.json"
    report.parent.mkdir(exist_ok=True)
    report.write_text(json.dumps({"files": log, "failures": failures, "occurrenceSummary": occurrence_summary,
                                  "warning": "GBIF records are a bounded API sample, not a complete occurrence download or range map"},
                                 ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"files": len(log), "failures": len(failures), "gbifSamples": len(occurrence_summary)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
