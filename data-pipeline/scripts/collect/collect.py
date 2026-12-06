"""Fetch immutable, attributed source snapshots for the Felidae graph.

Run from any directory: python3 data-pipeline/scripts/collect/collect.py
Only the Python standard library is required. Existing snapshots are verified,
never silently overwritten. Network failures are recorded in collection.json.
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
USER_AGENT = "FelidaeKnowledgeGraph/0.1 (academic source collection)"
ZENODO_ID = 21654811
FIGSHARE_IDS = (3559887, 3531875)
GBIF_CHECKLIST = "649319d4-ab3a-4291-ab8e-cae1442a76ec"


def fetch(url: str, *, retries: int = 3) -> bytes:
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json, text/plain, */*"})
            with urllib.request.urlopen(req, timeout=90) as response:
                return response.read()
        except (urllib.error.URLError, TimeoutError) as exc:
            if attempt == retries - 1:
                raise RuntimeError(f"{url}: {exc}") from exc
            time.sleep(2 ** attempt)
    raise AssertionError


def snapshot(path: Path, data: bytes, url: str, license_name: str, log: list[dict]) -> None:
    digest = hashlib.sha256(data).hexdigest()
    if path.exists():
        existing = hashlib.sha256(path.read_bytes()).hexdigest()
        if existing != digest:
            raise RuntimeError(f"Snapshot changed upstream: {path} ({existing} -> {digest}); use a new snapshot ID")
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    log.append({"path": str(path.relative_to(ROOT)), "sourceUrl": url, "license": license_name,
                "bytes": len(data), "sha256": digest})


def json_snapshot(path: Path, obj: object, url: str, license_name: str, log: list[dict]) -> None:
    snapshot(path, (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode(), url, license_name, log)


def main() -> None:
    RAW.mkdir(parents=True, exist_ok=True)
    log: list[dict] = []
    failures: list[dict] = []
    started = datetime.now(timezone.utc).isoformat()

    zenodo_url = f"https://zenodo.org/api/records/{ZENODO_ID}"
    record = json.loads(fetch(zenodo_url))
    license_name = record["metadata"]["license"]["id"]
    mdd = RAW / "mdd" / "v2.5"
    json_snapshot(mdd / "zenodo-record.json", record, zenodo_url, license_name, log)
    for item in record["files"]:
        name = item["key"]
        if name not in {"MDD_v2.5_6904species.csv", "META_v2.5.csv", "Species_Syn_v2.5.csv",
                        "TypeSpecimenMetadata_v2.5.csv", "release.toml"}:
            continue
        url = item["links"]["self"]
        try:
            data = fetch(url)
            if len(data) != item["size"]:
                raise RuntimeError(f"size mismatch: {name}")
            expected = item.get("checksum", "")
            if expected.startswith("md5:") and hashlib.md5(data).hexdigest() != expected[4:]:
                raise RuntimeError(f"MD5 mismatch: {name}")
            snapshot(mdd / name, data, url, license_name, log)
        except Exception as exc:
            failures.append({"source": "MDD", "file": name, "error": str(exc)})

    for article_id in FIGSHARE_IDS:
        url = f"https://api.figshare.com/v2/articles/{article_id}"
        try:
            article = json.loads(fetch(url))
            folder = RAW / ("eltontraits" if article_id == 3559887 else "pantheria") / str(article_id)
            lic = article["license"]["name"]
            json_snapshot(folder / "article.json", article, url, lic, log)
            wanted = {"MamFuncDat.txt", "MamFuncDatSources.txt"} if article_id == 3559887 else {"ECOL_90_184.zip"}
            for item in article["files"]:
                if item["name"] in wanted:
                    data = fetch(item["download_url"])
                    if len(data) != item["size"]:
                        raise RuntimeError(f"size mismatch: {item['name']}")
                    snapshot(folder / item["name"], data, item["download_url"], lic, log)
        except Exception as exc:
            failures.append({"source": "Figshare", "article": article_id, "error": str(exc)})

    checklist_url = f"https://api.gbif.org/v1/dataset/{GBIF_CHECKLIST}"
    try:
        obj = json.loads(fetch(checklist_url))
        json_snapshot(RAW / "gbif" / "checklist-metadata" / "dataset.json", obj, checklist_url,
                      obj.get("license", "unknown"), log)
    except Exception as exc:
        failures.append({"source": "GBIF checklist metadata", "error": str(exc)})

    # Preserve a complete source-specific Felidae slice, without field edits.
    main_table = mdd / "MDD_v2.5_6904species.csv"
    if main_table.exists():
        with main_table.open(newline="", encoding="utf-8-sig") as f:
            reader = csv.DictReader(f)
            rows = [row for row in reader if row.get("family") == "Felidae"]
            fieldnames = reader.fieldnames or []
        if len(rows) != 46:
            failures.append({"source": "MDD", "error": f"Felidae count {len(rows)} != documented 46"})
        else:
            import io
            out = io.StringIO(newline="")
            writer = csv.DictWriter(out, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(rows)
            snapshot(mdd / "Felidae_v2.5_unmodified_rows.csv", out.getvalue().encode("utf-8"),
                     str(main_table.relative_to(ROOT)), license_name, log)

    manifest = {"startedAt": started, "completedAt": datetime.now(timezone.utc).isoformat(),
                "files": log, "failures": failures,
                "scope": "Source snapshots and unmodified MDD Felidae rows; no entity alignment or inferred facts"}
    (ROOT / "reports").mkdir(exist_ok=True)
    report = ROOT / "reports" / "collection.json"
    report.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"files": len(log), "failures": failures}, ensure_ascii=False))


if __name__ == "__main__":
    main()
