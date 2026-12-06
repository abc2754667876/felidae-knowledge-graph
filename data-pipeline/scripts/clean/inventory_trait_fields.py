"""Account for every Felidae trait-table field, including fields not normalized yet."""
import csv
import io
import json
import zipfile
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data/interim/traits/all_field_candidates.csv"
REPORT = ROOT / "reports/trait-field-inventory.json"
MISSING = {"", "NA", "N/A", "-999", "-999.0", "-999.00"}


def main():
    counts, rows = Counter(), []

    def add(source, file_name, row_num, name, field, value):
        if (value or "").strip() in MISSING:
            counts[(source, "missing")] += 1
            return
        rows.append({"source": source, "sourceFile": file_name, "sourceRow": row_num,
                     "sourceName": name, "field": field, "rawValue": value,
                     "unitFromField": field.rsplit("_", 1)[-1] if source == "PanTHERIA" and field.endswith(("_g", "_mm", "_d", "_m")) else "",
                     "disposition": "raw_candidate_not_approved"})
        counts[(source, "present")] += 1

    elton = ROOT / "data/raw/eltontraits/3559887/MamFuncDat.txt"
    with elton.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f, delimiter="\t")
        elton_fields = [x for x in reader.fieldnames if x not in {"MSW3_ID", "Scientific", "MSWFamilyLatin"}]
        for row_num, r in enumerate(reader, 2):
            if r["MSWFamilyLatin"] == "Felidae":
                counts[("EltonTraits", "species_rows")] += 1
                for field in elton_fields:
                    add("EltonTraits", elton.name, row_num, r["Scientific"], field, r[field])
    archive_path = next((ROOT / "data/raw/pantheria/3531875").glob("*.zip"))
    table = "PanTHERIA_1-0_WR05_Aug2008.txt"
    with zipfile.ZipFile(archive_path) as archive:
        with archive.open(table) as source:
            reader = csv.DictReader(io.TextIOWrapper(source, encoding="latin1", newline=""), delimiter="\t")
            pantheria_fields = [x for x in reader.fieldnames if x not in {"MSW05_Order", "MSW05_Family", "MSW05_Genus", "MSW05_Species", "MSW05_Binomial"}]
            for row_num, r in enumerate(reader, 2):
                if r["MSW05_Family"] == "Felidae":
                    counts[("PanTHERIA", "species_rows")] += 1
                    for field in pantheria_fields:
                        add("PanTHERIA", table, row_num, r["MSW05_Binomial"], field, r[field])
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=["source", "sourceFile", "sourceRow", "sourceName", "field", "rawValue", "unitFromField", "disposition"], lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    report = {"sourceRows": {source: counts[(source, "species_rows")] for source in ("EltonTraits", "PanTHERIA")},
              "fieldCounts": {"EltonTraits": len(elton_fields), "PanTHERIA": len(pantheria_fields)},
              "presentCellCounts": {source: counts[(source, "present")] for source in ("EltonTraits", "PanTHERIA")},
              "missingCellCounts": {source: counts[(source, "missing")] for source in ("EltonTraits", "PanTHERIA")},
              "totalCandidateCells": len(rows),
              "note": "All non-ID source fields are inventoried; only selected fields have numeric validation in clean_traits.py"}
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
