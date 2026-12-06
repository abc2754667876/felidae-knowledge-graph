"""Collect bounded GloBI interaction candidates; no relationships are accepted here."""
import csv
import json
import time
import urllib.parse

from collect import RAW, ROOT, fetch, json_snapshot


def main():
    with (RAW / "mdd/v2.5/Felidae_v2.5_unmodified_rows.csv").open(newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    files, failures, counts = [], [], []
    for row in rows:
        name = row["sciName"].replace("_", " ")
        url = "https://api.globalbioticinteractions.org/interaction?" + urllib.parse.urlencode({
            "sourceTaxon": name, "interactionType": "eats", "limit": 1000})
        try:
            obj = json.loads(fetch(url))
            if not isinstance(obj.get("columns"), list) or not isinstance(obj.get("data"), list):
                raise ValueError("unexpected response shape")
            json_snapshot(RAW / "globi" / "mdd-v2.5-eats-candidates" / f"mdd-{row['id']}.json", obj,
                          url, "Underlying study rights unverified; internal candidate only", files)
            counts.append({"mddId": row["id"], "scientificName": name, "rows": len(obj["data"]), "limit": 1000})
        except Exception as exc:
            failures.append({"scientificName": name, "error": str(exc)})
        time.sleep(0.2)
    report = ROOT / "reports" / "globi-collection.json"
    report.write_text(json.dumps({"files": files, "failures": failures, "counts": counts,
                                  "warning": "Candidates may include coarse target taxa, synonyms and disputed interactions; no accepted PREYS_ON facts"},
                                 ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"files": len(files), "failures": len(failures), "rows": sum(x['rows'] for x in counts)}))


if __name__ == "__main__":
    main()
