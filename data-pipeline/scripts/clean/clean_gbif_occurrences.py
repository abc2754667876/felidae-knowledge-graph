"""Stream a DOI-backed GBIF archive into auditable map-quality classes.

Accepted means usable as an ordinary map point under the current conservative
rules; it does not imply a range map, abundance estimate, or media permission.
"""
import csv
import io
import json
import re
import zipfile
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REPORT = ROOT / "reports/gbif-cleaning.json"
FIELDS = ["gbifID", "mddId", "speciesKey", "scientificName", "datasetKey", "occurrenceID",
          "eventDate", "year", "decimalLatitude", "decimalLongitude", "coordinateUncertaintyInMeters",
          "basisOfRecord", "occurrenceStatus", "establishmentMeans", "license", "issue",
          "qualityClass", "reasonCodes", "downloadDoi"]
REVIEW_FLAGS = {"COUNTRY_COORDINATE_MISMATCH", "COUNTRY_MISMATCH", "TAXON_MATCH_FUZZY",
                "COORDINATE_PRECISION_INVALID", "GEODETIC_DATUM_INVALID", "RECORDED_DATE_INVALID"}


def load_mapping():
    path = ROOT / "data/interim/taxon-mapping/v2.5/candidates.csv"
    with path.open(encoding="utf-8", newline="") as f:
        candidates = list(csv.DictReader(f))
    by_key = defaultdict(list)
    for row in candidates:
        if row["gbifSpeciesKey"]:
            by_key[row["gbifSpeciesKey"]].append(row)
    return by_key


def classify(r, by_key, snapshot_day):
    excluded, review, coarse = set(), set(), set()
    key = r["speciesKey"]
    candidates = by_key.get(key, [])
    mdd_id = ""
    if len(candidates) != 1:
        review.add("taxon_ambiguous" if candidates else "taxon_unmatched")
    elif candidates[0]["gbifDecisionStatus"] not in {"approved_exact_name", "approved_name_change"}:
        review.add("taxon_" + candidates[0]["gbifDecisionStatus"])
    else:
        mdd_id = candidates[0]["mddId"]
        if candidates[0]["isDomestic"] == "1":
            excluded.add("domestic_taxon")
    if r["occurrenceStatus"] != "DETECTED":
        excluded.add("not_detected")
    if r["basisOfRecord"] == "FOSSIL_SPECIMEN":
        excluded.add("fossil_specimen")
    if r["basisOfRecord"] == "LIVING_SPECIMEN":
        review.add("living_specimen")
    if r["establishmentMeans"] in {"introduced", "uncertain"}:
        review.add("establishment_" + r["establishmentMeans"])
    try:
        lat, lon = float(r["decimalLatitude"]), float(r["decimalLongitude"])
        if not (-90 <= lat <= 90 and -180 <= lon <= 180) or (lat == 0 and lon == 0):
            excluded.add("invalid_or_zero_coordinate")
    except (TypeError, ValueError):
        excluded.add("invalid_or_zero_coordinate")
    year = r["year"]
    if not year:
        coarse.add("missing_year")
    else:
        try:
            if not 1000 <= int(year) <= snapshot_day.year:
                review.add("year_out_of_range")
        except ValueError:
            review.add("year_out_of_range")
    if not r["eventDate"]:
        coarse.add("missing_event_date")
    else:
        m = re.match(r"^(\d{4})(?:$|[-T/])", r["eventDate"])
        if not m or int(m.group(1)) > snapshot_day.year:
            review.add("event_date_invalid_or_future")
        elif year and m.group(1) != year:
            review.add("event_year_mismatch")
        full_date = re.match(r"^(\d{4}-\d{2}-\d{2})(?:$|T|/)", r["eventDate"])
        if full_date:
            try:
                if date.fromisoformat(full_date.group(1)) > snapshot_day:
                    review.add("event_date_invalid_or_future")
            except ValueError:
                review.add("event_date_invalid_or_future")
    uncertainty = r["coordinateUncertaintyInMeters"]
    if not uncertainty:
        coarse.add("missing_coordinate_uncertainty")
    else:
        try:
            metres = float(uncertainty)
            if metres < 0:
                review.add("invalid_coordinate_uncertainty")
            elif metres > 10000:
                coarse.add("coordinate_uncertainty_gt_10km")
        except ValueError:
            review.add("invalid_coordinate_uncertainty")
    flags = set(r["issue"].split(";")) if r["issue"] else set()
    review.update("gbif_" + flag.lower() for flag in flags & REVIEW_FLAGS)
    if not r["license"]:
        review.add("missing_license")
    if excluded:
        quality = "excluded"
    elif review:
        quality = "review"
    elif coarse:
        quality = "coarse_only"
    else:
        quality = "accepted"
    return mdd_id, quality, sorted(excluded | review | coarse)


def main():
    download = json.loads((ROOT / "reports/gbif-full-download.json").read_text())
    archive_path = ROOT / download["archivePath"]
    if not archive_path.exists():
        raise RuntimeError("GBIF DOI archive is unavailable locally")
    snapshot_day = date.fromisoformat(download["created"][:10])
    by_key = load_mapping()
    out_dir = ROOT / "data/interim/gbif" / download["downloadKey"]
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / "occurrences.csv"
    counts, reasons = Counter(), Counter()
    seen = set()
    with zipfile.ZipFile(archive_path) as archive:
        names = [n for n in archive.namelist() if n.endswith(".csv")]
        if len(names) != 1:
            raise RuntimeError("Expected one GBIF occurrence CSV")
        with archive.open(names[0]) as source, out_path.open("w", encoding="utf-8", newline="") as target:
            reader = csv.DictReader(io.TextIOWrapper(source, encoding="utf-8-sig", newline=""), delimiter="\t")
            required = set(FIELDS) - {"mddId", "qualityClass", "reasonCodes", "downloadDoi"}
            if not required.issubset(reader.fieldnames or []):
                raise RuntimeError(f"Missing GBIF columns: {sorted(required - set(reader.fieldnames or []))}")
            writer = csv.DictWriter(target, fieldnames=FIELDS, lineterminator="\n")
            writer.writeheader()
            for r in reader:
                gid = r["gbifID"]
                if not gid or gid in seen:
                    raise RuntimeError(f"Duplicate/empty gbifID: {gid}")
                seen.add(gid)
                mdd_id, quality, reason_codes = classify(r, by_key, snapshot_day)
                writer.writerow({**{k: r.get(k, "") for k in FIELDS}, "mddId": mdd_id,
                                 "qualityClass": quality, "reasonCodes": "|".join(reason_codes),
                                 "downloadDoi": download["doi"]})
                counts[quality] += 1
                reasons.update(reason_codes)
    if len(seen) != download["parsedRecordCount"]:
        raise RuntimeError(f"Parsed {len(seen)} records, expected {download['parsedRecordCount']}")
    report = {"downloadKey": download["downloadKey"], "doi": download["doi"],
              "inputRecords": len(seen), "qualityClasses": dict(sorted(counts.items())),
              "reasonCounts": dict(sorted(reasons.items())),
              "rules": {"pointUncertaintyMaxMeters": 10000,
                        "taxon": "unique exact accepted MDD/GBIF mapping only",
                        "date": "no future year relative to download creation date",
                        "licenses": "preserved per occurrence; publication rights require separate review"}}
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"records": len(seen), "qualityClasses": report["qualityClasses"]}))


if __name__ == "__main__":
    main()
