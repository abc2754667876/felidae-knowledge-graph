"""Verify raw snapshot checksums and the documented MDD taxonomy baseline."""
import csv
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def main():
    reports = [ROOT / "reports" / "collection.json", ROOT / "reports" / "api-collection.json"]
    globi_report = ROOT / "reports" / "globi-collection.json"
    if globi_report.exists():
        reports.append(globi_report)
    iucn_report = ROOT / "reports" / "iucn-collection.json"
    # Licensed IUCN responses stay local and are intentionally absent on clones.
    if iucn_report.exists() and (ROOT / "data/raw/iucn").is_dir():
        reports.append(iucn_report)
    alias_report = ROOT / "reports" / "iucn-alias-candidates.json"
    if alias_report.exists() and (ROOT / "data/raw/iucn").is_dir():
        reports.append(alias_report)
    checked = set()
    for report in reports:
        manifest = json.loads(report.read_text())
        for item in manifest["files"]:
            path = ROOT / item["path"]
            assert path.is_file(), path
            assert path.stat().st_size == item["bytes"], path
            assert hashlib.sha256(path.read_bytes()).hexdigest() == item["sha256"], path
            checked.add(item["path"])
        assert not manifest["failures"], manifest["failures"]
    path = ROOT / "data" / "raw" / "mdd" / "v2.5" / "Felidae_v2.5_unmodified_rows.csv"
    with path.open(encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    assert len(rows) == 46
    assert {r["family"] for r in rows} == {"Felidae"}
    assert len({r["id"] for r in rows}) == 46
    assert len({r["genus"] for r in rows}) == 14
    assert len({r["subfamily"] for r in rows}) == 2
    assert sum(r["domestic"] == "1" for r in rows) == 1
    assert sum(r["extinct"] == "0" for r in rows) == 46
    wd = json.loads((ROOT / "data/raw/wikidata/mdd-v2.5-match/sparql-results.json").read_text())
    names = {b["name"]["value"] for b in wd["results"]["bindings"]}
    assert names == {r["sciName"].replace("_", " ") for r in rows}
    if iucn_report.exists():
        iucn = json.loads(iucn_report.read_text())
        assert len(iucn["taxonLookups"]) == 46
        assert {x["mddId"] for x in iucn["taxonLookups"]} == {r["id"] for r in rows}
    plan_path = ROOT / "reports/gbif-download-plan.json"
    if plan_path.exists():
        plan = json.loads(plan_path.read_text())
        request = json.loads((ROOT / "config/gbif-download-request.json").read_text())
        predicates = request["predicate"]["predicates"]
        assert request["format"] == "SIMPLE_CSV"
        assert request["checklistKey"] == plan["taxonomyChecklistKey"]
        assert len(plan["included"]) == 43 and len(plan["excluded"]) == 3
        assert {x["taxonKey"] for x in plan["included"]} == set(predicates[0]["values"])
        assert predicates[1] == {"type": "equals", "key": "HAS_COORDINATE", "value": "true"}
    download_report = ROOT / "reports/gbif-full-download.json"
    if download_report.exists():
        report = json.loads(download_report.read_text())
        assert report["status"] == "SUCCEEDED"
        assert report["doi"] and report["audit"]["rowCount"] == report["parsedRecordCount"]
        assert report["metadataTotalRecords"] == (
            report["parsedRecordCount"] + report["audit"]["embeddedNewlineCount"]
        )
        archive = ROOT / report["archivePath"]
        if archive.exists():
            assert archive.stat().st_size == report["archiveBytes"]
            assert hashlib.sha256(archive.read_bytes()).hexdigest() == report["sha256"]
    print(f"Verified {len(checked)} raw files; MDD 46 species / 14 genera / 2 subfamilies; Wikidata 46 name candidates")


if __name__ == "__main__":
    main()
