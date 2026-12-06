"""Separate MDD auxiliary facts without treating type localities as observations."""
import csv
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "data/raw/mdd/v2.5/Felidae_v2.5_unmodified_rows.csv"
OUT = ROOT / "data/interim/mdd/v2.5"
REPORT = ROOT / "reports/mdd-auxiliary-cleaning.json"


def present(value):
    return (value or "").strip() not in {"", "NA", "N/A"}


def write(filename, rows, fields):
    with (OUT / filename).open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def main():
    with SOURCE.open(encoding="utf-8", newline="") as f:
        source = list(csv.DictReader(f))
    localities, aliases, subspecies, notes = [], [], [], []
    for r in source:
        mid = r["id"]
        lat, lon = r["typeLocalityLatitude"].strip(), r["typeLocalityLongitude"].strip()
        if bool(lat) != bool(lon):
            raise RuntimeError(f"Incomplete type-locality coordinate pair: {mid}")
        if lat and not (-90 <= float(lat) <= 90 and -180 <= float(lon) <= 180):
            raise RuntimeError(f"Invalid type-locality coordinate: {mid}")
        localities.append({"mddId": mid, "typeLocalityRaw": r["typeLocality"],
                           "latitude": lat, "longitude": lon, "locationKind": "type_locality",
                           "notAnOccurrence": "1", "sourceVersion": "MDD v2.5"})
        for alias in r["otherCommonNames"].split("|") if present(r["otherCommonNames"]) else []:
            alias = alias.strip()
            if alias:
                aliases.append({"mddId": mid, "commonNameEn": alias, "sourceField": "otherCommonNames"})
        if present(r["subspecies"]):
            subspecies.append({"mddId": mid, "subspeciesRaw": r["subspecies"],
                               "reviewStatus": "unparsed_text", "reason": "contains synonyms and possible fossil taxa"})
        for field in ("taxonomyNotes", "distributionNotes"):
            if present(r[field]):
                notes.append({"mddId": mid, "field": field, "textRaw": r[field],
                              "citationRaw": r.get(field + "Citation", "")})
    write("type_localities.csv", localities, ["mddId", "typeLocalityRaw", "latitude", "longitude", "locationKind", "notAnOccurrence", "sourceVersion"])
    write("common_name_aliases.csv", aliases, ["mddId", "commonNameEn", "sourceField"])
    write("subspecies_text.csv", subspecies, ["mddId", "subspeciesRaw", "reviewStatus", "reason"])
    write("source_notes.csv", notes, ["mddId", "field", "textRaw", "citationRaw"])
    report = {"species": len(localities), "typeLocalityCoordinates": sum(bool(r["latitude"]) for r in localities),
              "englishAliasRows": len(aliases), "subspeciesTextRows": len(subspecies),
              "sourceNoteRows": len(notes),
              "note": "Type localities are not occurrence records; subspecies text is not a validated subspecies taxonomy"}
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
