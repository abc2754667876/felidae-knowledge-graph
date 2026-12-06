"""Query documented historical-name candidates; do not align them automatically."""
import hashlib
import json
import os
import time
import urllib.parse

from collect_iucn import BASE, RAW, ROOT, get, save

CANDIDATES = [
    ("1005980", "Caracal aurata", "MDD iucnStatus old-name qualifier"),
    ("1005993", "Leopardus colocolo", "MDD iucnStatus old-name qualifier"),
    ("1006000", "Leopardus munoai", "MDD CMW_sciName historical taxonomy"),
]


def main():
    key = os.environ.get("IUCN_API_KEY")
    if not key:
        raise SystemExit("Set IUCN_API_KEY in the environment")
    version = json.loads((RAW / "iucn/2026-2/red-list-version.json").read_text())["red_list_version"]
    folder = RAW / "iucn" / version
    files, results, failures = [], [], []
    ids = set()
    for mdd_id, name, reason in CANDIDATES:
        genus, epithet = name.split(" ", 1)
        path = "taxa/scientific_name?" + urllib.parse.urlencode({"genus_name": genus, "species_name": epithet})
        try:
            status, body = get(path, key)
            save(folder / "alias-candidates" / f"mdd-{mdd_id}-{genus}-{epithet}.json", body, BASE + path, files)
            obj = json.loads(body)
            assessments = obj.get("assessments", [])
            ids.update(int(a["assessment_id"]) for a in assessments if a.get("assessment_id") is not None)
            results.append({"mddId": mdd_id, "queriedName": name, "reason": reason, "httpStatus": status,
                            "returnedName": obj.get("taxon", {}).get("scientific_name"),
                            "assessmentIds": [a.get("assessment_id") for a in assessments],
                            "alignmentStatus": "unreviewed-candidate"})
        except Exception as exc:
            failures.append({"mddId": mdd_id, "queriedName": name, "error": str(exc)})
        time.sleep(0.45)
    for assessment_id in sorted(ids):
        path = f"assessment/{assessment_id}"
        try:
            status, body = get(path, key)
            if status != 200:
                raise RuntimeError(f"IUCN HTTP {status} for assessment {assessment_id}")
            save(folder / "assessments" / f"{assessment_id}.json", body, BASE + path, files)
        except Exception as exc:
            failures.append({"assessmentId": assessment_id, "error": str(exc)})
        time.sleep(0.45)
    report = ROOT / "reports/iucn-alias-candidates.json"
    report.write_text(json.dumps({"redListVersion": version, "files": files, "results": results,
                                  "failures": failures, "warning": "Historical-name responses do not establish taxonomic identity"},
                                 ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"candidates": len(results), "assessmentIds": len(ids), "failures": len(failures)}))


if __name__ == "__main__":
    main()
