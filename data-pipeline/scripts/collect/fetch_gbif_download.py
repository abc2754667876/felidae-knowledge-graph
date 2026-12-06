"""Fetch and verify a completed, DOI-backed GBIF occurrence download.

Usage: python3 data-pipeline/scripts/collect/fetch_gbif_download.py DOWNLOAD_KEY
The archive is local and Git-ignored. The report records the DOI, source URL,
checksum, record count, licenses, and taxonomy coverage.
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import sys
import urllib.request
import zipfile
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
API = "https://api.gbif.org/v1/occurrence/download/"


def get_json(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "FelidaeKnowledgeGraph/0.1 (academic source collection)"})
    with urllib.request.urlopen(req, timeout=60) as response:
        return json.load(response)


def get_text(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "FelidaeKnowledgeGraph/0.1 (academic source collection)"})
    with urllib.request.urlopen(req, timeout=60) as response:
        return response.read().decode("utf-8").strip()


def fetch_zip(url: str, path: Path) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = path.with_suffix(path.suffix + ".part")
    if not path.exists():
        offset = partial.stat().st_size if partial.exists() else 0
        headers = {"User-Agent": "FelidaeKnowledgeGraph/0.1 (academic source collection)"}
        if offset:
            headers["Range"] = f"bytes={offset}-"
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=120) as response:
            if offset and response.status != 206:
                offset = 0  # Server ignored Range: start a fresh file.
            with partial.open("ab" if offset else "wb") as output:
                while chunk := response.read(1024 * 1024):
                    output.write(chunk)
        partial.replace(path)
    digest = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def inspect_zip(path: Path, expected_keys: set[str]) -> dict:
    licenses, species, statuses, basis = Counter(), Counter(), Counter(), Counter()
    seen = set()
    bad_coordinates = 0
    row_count = 0
    rows_with_embedded_newlines = 0
    embedded_newlines = 0
    with zipfile.ZipFile(path) as archive:
        candidates = [n for n in archive.namelist() if n.lower().endswith((".csv", ".txt")) and not n.startswith("__MACOSX")]
        if not candidates:
            raise RuntimeError("No occurrence table in GBIF archive")
        table_name = max(candidates, key=lambda n: archive.getinfo(n).file_size)
        with archive.open(table_name) as stream:
            text = io.TextIOWrapper(stream, encoding="utf-8-sig", newline="")
            reader = csv.DictReader(text, delimiter="\t")
            required = {"gbifID", "datasetKey", "license", "speciesKey", "decimalLatitude", "decimalLongitude"}
            if not required.issubset(reader.fieldnames or []):
                raise RuntimeError(f"Missing required columns: {sorted(required - set(reader.fieldnames or []))}")
            for row in reader:
                row_count += 1
                row_newlines = sum(value.count("\n") for value in row.values() if isinstance(value, str))
                if row_newlines:
                    rows_with_embedded_newlines += 1
                    embedded_newlines += row_newlines
                gbif_id = row["gbifID"]
                if not gbif_id or gbif_id in seen:
                    raise RuntimeError(f"Empty or duplicate gbifID at row {row_count}: {gbif_id}")
                seen.add(gbif_id)
                if not row["datasetKey"]:
                    raise RuntimeError(f"Missing datasetKey for {gbif_id}")
                licenses[row["license"] or "missing"] += 1
                species[row["speciesKey"] or "missing"] += 1
                statuses[row.get("occurrenceStatus", "") or "missing"] += 1
                basis[row.get("basisOfRecord", "") or "missing"] += 1
                try:
                    lat, lon = float(row["decimalLatitude"]), float(row["decimalLongitude"])
                    if not -90 <= lat <= 90 or not -180 <= lon <= 180:
                        bad_coordinates += 1
                except ValueError:
                    bad_coordinates += 1
    unexpected = {k: v for k, v in species.items() if k not in expected_keys}
    return {"tableName": table_name, "rowCount": row_count, "uniqueGbifIds": len(seen),
            "rowsWithEmbeddedNewlines": rows_with_embedded_newlines,
            "embeddedNewlineCount": embedded_newlines,
            "licenseCounts": dict(licenses), "speciesKeyCounts": dict(species),
            "unexpectedSpeciesKeys": unexpected, "occurrenceStatusCounts": dict(statuses),
            "basisOfRecordCounts": dict(basis), "badCoordinateCount": bad_coordinates}


def main(key: str) -> None:
    if not key or "/" in key or ".." in key:
        raise SystemExit("Pass a GBIF download key")
    metadata_url = API + key
    metadata = get_json(metadata_url)
    request = json.loads((ROOT / "config/gbif-download-request.json").read_text())
    actual_request = metadata.get("request") or {}
    for field in ("format", "checklistKey", "predicate"):
        if actual_request.get(field) != request[field]:
            raise RuntimeError(f"GBIF download request differs from the saved plan: {field}")
    if metadata.get("status") != "SUCCEEDED":
        raise SystemExit(f"Download {key} status: {metadata.get('status')}; rerun when SUCCEEDED")
    link = metadata.get("downloadLink")
    if not link or not link.startswith("https://"):
        raise RuntimeError("Missing HTTPS downloadLink")
    folder = ROOT / "data/raw/gbif/downloads" / key
    archive_path = folder / f"{key}.zip"
    sha256 = fetch_zip(link, archive_path)
    plan = json.loads((ROOT / "reports/gbif-download-plan.json").read_text())
    expected_keys = {x["taxonKey"] for x in plan["included"]}
    audit = inspect_zip(archive_path, expected_keys)
    expected_count = metadata.get("totalRecords")
    if expected_count is not None and audit["rowCount"] != expected_count:
        # Some GBIF simple CSV fields contain quoted line breaks. The metadata
        # count can match physical lines rather than parsed occurrence records.
        if audit["rowCount"] + audit["embeddedNewlineCount"] != expected_count:
            raise RuntimeError(f"Parsed {audit['rowCount']} records; GBIF metadata says {expected_count}; "
                               f"{audit['embeddedNewlineCount']} embedded newlines cannot explain the difference")
    if audit["badCoordinateCount"]:
        raise RuntimeError(f"{audit['badCoordinateCount']} out-of-range or missing coordinates")
    if audit["unexpectedSpeciesKeys"]:
        raise RuntimeError(f"Unexpected species keys: {audit['unexpectedSpeciesKeys']}")
    citation = get_text(metadata_url + "/citation")
    report = {"downloadKey": key, "doi": metadata.get("doi"), "citation": citation,
              "metadataUrl": metadata_url, "downloadUrl": link, "status": metadata["status"],
              "created": metadata.get("created"), "numberDatasets": metadata.get("numberDatasets"),
              "metadataTotalRecords": expected_count, "parsedRecordCount": audit["rowCount"],
              "countDiscrepancyExplanation": (
                  f"The {audit['embeddedNewlineCount']} extra physical line breaks occur inside quoted CSV cells"
                  if expected_count != audit["rowCount"] else None),
              "archivePath": str(archive_path.relative_to(ROOT)),
              "archiveBytes": archive_path.stat().st_size, "sha256": sha256, "audit": audit,
              "warning": "GBIF occurrence records are observations, not a complete geographic range or abundance"}
    report_path = ROOT / "reports/gbif-full-download.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"key": key, "doi": report["doi"], "rows": audit["rowCount"],
                      "bytes": report["archiveBytes"], "sha256": sha256}, ensure_ascii=False))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(sys.argv[1])
