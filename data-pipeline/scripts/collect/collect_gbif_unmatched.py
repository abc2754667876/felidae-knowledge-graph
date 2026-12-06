"""Check literal-name GBIF occurrence counts for MDD names absent from match API."""
import hashlib
import json
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def main():
    plan = json.loads((ROOT / "reports/gbif-download-plan.json").read_text())
    output = ROOT / "data/raw/gbif/unmatched-name-queries"
    output.mkdir(parents=True, exist_ok=True)
    results = []
    for row in plan["excluded"]:
        url = "https://api.gbif.org/v1/occurrence/search?" + urllib.parse.urlencode({
            "scientificName": row["mddName"], "hasCoordinate": "true", "limit": 0})
        req = urllib.request.Request(url, headers={"User-Agent": "FelidaeKnowledgeGraph/0.1 (academic source collection)"})
        with urllib.request.urlopen(req, timeout=30) as response:
            body = response.read()
        obj = json.loads(body)
        path = output / f"mdd-{row['mddId']}.json"
        if path.exists() and path.read_bytes() != body:
            raise RuntimeError(f"Existing snapshot differs: {path}")
        path.write_bytes(body)
        results.append({"mddId": row["mddId"], "mddName": row["mddName"], "count": obj["count"],
                        "sourceUrl": url, "path": str(path.relative_to(ROOT)),
                        "bytes": len(body), "sha256": hashlib.sha256(body).hexdigest()})
    (ROOT / "reports/gbif-unmatched-names.json").write_text(json.dumps({"queries": results}, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"queries": len(results), "counts": {x['mddName']: x['count'] for x in results}}, ensure_ascii=False))


if __name__ == "__main__":
    main()
