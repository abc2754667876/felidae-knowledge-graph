"""Collect IUCN v4 Felidae assessments into a local, Git-ignored snapshot.

Set IUCN_API_KEY in the environment. Never put the key in source files or URLs.
The raw responses are for the account holder's non-commercial project use.
"""
from __future__ import annotations

import csv
import hashlib
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "raw"
BASE = "https://api.iucnredlist.org/api/v4/"
DELAY = 0.45


def get(path: str, key: str) -> tuple[int, bytes]:
    url = BASE + path
    req = urllib.request.Request(url, headers={
        "Authorization": "Bearer " + key,
        "Accept": "application/json",
        "User-Agent": "FelidaeKnowledgeGraph/0.1 (non-commercial conservation education)",
    })
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=45) as response:
                return response.status, response.read()
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return 404, exc.read()
            if exc.code not in (429, 500, 502, 503, 504) or attempt == 3:
                raise RuntimeError(f"IUCN HTTP {exc.code} for {path}") from None
            time.sleep(3 * (attempt + 1))
        except (urllib.error.URLError, TimeoutError) as exc:
            if attempt == 3:
                raise RuntimeError(f"IUCN request failed for {path}: {type(exc).__name__}") from None
            time.sleep(3 * (attempt + 1))
    raise AssertionError


def save(path: Path, data: bytes, url: str, files: list[dict]) -> None:
    digest = hashlib.sha256(data).hexdigest()
    if path.exists():
        if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise RuntimeError(f"Existing immutable snapshot differs: {path}")
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_bytes(data)
        tmp.replace(path)
    files.append({"path": str(path.relative_to(ROOT)), "sourceUrl": url, "sha256": digest, "bytes": len(data),
                  "rightsStatus": "restricted-local", "source": "IUCN Red List API v4"})


def main() -> None:
    key = os.environ.get("IUCN_API_KEY")
    if not key:
        raise SystemExit("Set IUCN_API_KEY in the environment")
    started = datetime.now(timezone.utc).isoformat()
    _, body = get("information/red_list_version", key)
    version = json.loads(body)["red_list_version"]
    folder = RAW / "iucn" / version
    files: list[dict] = []
    failures: list[dict] = []
    lookup: list[dict] = []
    save(folder / "red-list-version.json", body, BASE + "information/red_list_version", files)
    with (RAW / "mdd/v2.5/Felidae_v2.5_unmodified_rows.csv").open(encoding="utf-8", newline="") as f:
        mdd = list(csv.DictReader(f))
    ids: set[int] = set()
    for row in mdd:
        scientific = row["sciName"].replace("_", " ")
        genus, epithet = scientific.split(" ", 1)
        path = "taxa/scientific_name?" + urllib.parse.urlencode({"genus_name": genus, "species_name": epithet})
        try:
            status, body = get(path, key)
            save(folder / "taxa" / f"mdd-{row['id']}.json", body, BASE + path, files)
            if status == 404:
                lookup.append({"mddId": row["id"], "mddName": scientific, "httpStatus": 404,
                               "assessmentIds": [], "note": "not found by exact MDD name"})
            else:
                data = json.loads(body)
                assessments = data.get("assessments", [])
                for a in assessments:
                    if a.get("assessment_id") is not None:
                        ids.add(int(a["assessment_id"]))
                lookup.append({"mddId": row["id"], "mddName": scientific, "httpStatus": status,
                               "iucnTaxonName": data.get("taxon", {}).get("scientific_name"),
                               "iucnSisId": data.get("taxon", {}).get("sis_id"),
                               "assessmentIds": [a.get("assessment_id") for a in assessments],
                               "latestGlobalIds": [a.get("assessment_id") for a in assessments
                                                   if a.get("latest") and any(str(s.get("code")) == "1" for s in a.get("scopes", []))]})
        except Exception as exc:
            failures.append({"stage": "taxon", "mddId": row["id"], "name": scientific, "error": str(exc)})
        time.sleep(DELAY)
    for assessment_id in sorted(ids):
        path = f"assessment/{assessment_id}"
        try:
            status, body = get(path, key)
            if status != 200:
                raise RuntimeError(f"IUCN HTTP {status} for assessment {assessment_id}")
            data = json.loads(body)
            if int(data.get("assessment_id", -1)) != assessment_id:
                raise RuntimeError(f"Assessment ID mismatch: {assessment_id}")
            save(folder / "assessments" / f"{assessment_id}.json", body, BASE + path, files)
        except Exception as exc:
            failures.append({"stage": "assessment", "assessmentId": assessment_id, "error": str(exc)})
        time.sleep(DELAY)
    report = ROOT / "reports" / "iucn-collection.json"
    report.write_text(json.dumps({"startedAt": started, "completedAt": datetime.now(timezone.utc).isoformat(),
                                  "redListVersion": version, "files": files, "failures": failures,
                                  "taxonLookups": lookup,
                                  "notice": "Raw responses are local, Git-ignored and not for open redistribution; matching to MDD concepts requires review"},
                                 ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"version": version, "taxonLookups": len(lookup), "assessmentIds": len(ids),
                      "files": len(files), "failures": len(failures)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
