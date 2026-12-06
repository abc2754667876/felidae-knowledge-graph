"""Audit licenses and unresolved location sensitivity before map publication."""
import csv
import io
import json
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REPORT = ROOT / "reports/gbif-release-audit.json"


def main():
    download = json.loads((ROOT / "reports/gbif-full-download.json").read_text())
    cleaned = ROOT / "data/interim/gbif" / download["downloadKey"] / "occurrences.csv"
    licenses, basis, flags = defaultdict(Counter), defaultdict(Counter), Counter()
    with cleaned.open(encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            category = r["qualityClass"]
            licenses[category][r["license"] or "missing"] += 1
            basis[category][r["basisOfRecord"] or "missing"] += 1
            if category == "accepted":
                for flag in r["issue"].split(";") if r["issue"] else []:
                    if flag in {"COORDINATE_ROUNDED", "GEODETIC_DATUM_ASSUMED_WGS84"}:
                        flags[flag] += 1
    with zipfile.ZipFile(ROOT / download["archivePath"]) as archive:
        name = next(n for n in archive.namelist() if n.endswith(".csv"))
        with archive.open(name) as source:
            header = next(csv.reader(io.TextIOWrapper(source, encoding="utf-8-sig"), delimiter="\t"))
    sensitive_columns = [x for x in ("informationWithheld", "dataGeneralizations", "coordinateUncertaintyInMeters") if x in header]
    report = {"doi": download["doi"],
              "licensesByQuality": {k: dict(sorted(v.items())) for k, v in sorted(licenses.items())},
              "basisByQuality": {k: dict(sorted(v.items())) for k, v in sorted(basis.items())},
              "acceptedWithSelectedIssueFlags": dict(sorted(flags.items())),
              "sensitivityColumnsPresent": sensitive_columns,
              "publicationApprovedRecords": 0,
              "publicationBlockers": ["no record-level sensitive-location review",
                                      "CC BY attribution and CC BY-NC use conditions not implemented in display/export",
                                      "source dataset restrictions and generalized coordinates not reviewed"],
              "note": "Quality-class accepted records are not automatically publishable"}
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"acceptedQuality": sum(licenses["accepted"].values()),
                      "publicationApproved": 0, "sensitivityColumns": sensitive_columns}))


if __name__ == "__main__":
    main()
