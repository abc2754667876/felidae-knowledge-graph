"""Extract Felidae trait candidates; preserve old names, raw values and units."""
import csv
import io
import json
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data/interim/traits/candidates.csv"
REPORT = ROOT / "reports/traits-cleaning.json"
FIELDS = ["source", "sourceFile", "sourceRow", "sourceName", "mddIdCandidate", "mddNameCandidate",
          "matchStatus", "field", "rawValue", "unitFromField", "sourceReference", "certaintyRaw",
          "speciesLevelRaw", "reviewStatus"]
ELTON_FIELDS = ["BodyMass-Value", "ForStrat-Value", "Activity-Nocturnal",
                "Activity-Crepuscular", "Activity-Diurnal", "Diet-Inv", "Diet-Vend",
                "Diet-Vect", "Diet-Vfish", "Diet-Vunk", "Diet-Scav", "Diet-Fruit",
                "Diet-Nect", "Diet-Seed", "Diet-PlantO"]
PANTHERIA_FIELDS = ["5-1_AdultBodyMass_g", "13-1_AdultHeadBodyLen_mm",
                    "9-1_GestationLen_d", "15-1_LitterSize", "17-1_MaxLongevity_m"]
MISSING = {"", "NA", "N/A", "-999", "-999.0", "-999.00"}


def match(name, exact, historical):
    if name in exact and len(exact[name]) == 1:
        return exact[name][0], "exact_name_candidate"
    if name in historical and len(historical[name]) == 1:
        return historical[name][0], "historical_name_review"
    return None, "unmatched_or_ambiguous"


def main():
    with (ROOT / "data/interim/mdd/v2.5/species.csv").open(encoding="utf-8", newline="") as f:
        species = list(csv.DictReader(f))
    raw_mdd = list(csv.DictReader((ROOT / "data/raw/mdd/v2.5/Felidae_v2.5_unmodified_rows.csv").open(encoding="utf-8")))
    exact, historical = defaultdict(list), defaultdict(list)
    by_id = {r["mddId"]: r for r in species}
    for r in species:
        exact[r["scientificName"]].append(r["mddId"])
    for r in raw_mdd:
        old = r["MSW3_sciName"].replace("_", " ")
        if old not in MISSING and old != r["sciName"].replace("_", " "):
            historical[old].append(r["id"])
    counts, matches = Counter(), Counter()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=FIELDS, lineterminator="\n")
        writer.writeheader()

        def emit(source, source_file, source_row, name, field, value, reference="", certainty="", species_level=""):
            if value is None or str(value).strip() in MISSING:
                counts["missing_values_skipped"] += 1
                return
            mid, match_status = match(name, exact, historical)
            matches[match_status] += 1
            unit = field.rsplit("_", 1)[-1] if source == "PanTHERIA" and field.endswith(("_g", "_mm", "_d", "_m")) else ""
            writer.writerow({"source": source, "sourceFile": source_file, "sourceRow": source_row,
                             "sourceName": name, "mddIdCandidate": mid or "",
                             "mddNameCandidate": by_id[mid]["scientificName"] if mid else "",
                             "matchStatus": match_status, "field": field, "rawValue": value,
                             "unitFromField": unit, "sourceReference": reference, "certaintyRaw": certainty,
                             "speciesLevelRaw": species_level, "reviewStatus": "review"})
            counts[source] += 1

        elton = ROOT / "data/raw/eltontraits/3559887/MamFuncDat.txt"
        with elton.open(encoding="utf-8-sig", newline="") as source:
            for row_num, r in enumerate(csv.DictReader(source, delimiter="\t"), 2):
                if r["MSWFamilyLatin"] != "Felidae":
                    continue
                name = r["Scientific"]
                for field in ELTON_FIELDS:
                    prefix = field.split("-", 1)[0]
                    emit("EltonTraits", elton.name, row_num, name, field, r[field],
                         r.get(prefix + "-Source", ""), r.get(prefix + "-Certainty", ""),
                         r.get("BodyMass-SpecLevel", "") if field == "BodyMass-Value" else "")

        archive_path = next((ROOT / "data/raw/pantheria/3531875").glob("*.zip"))
        table = "PanTHERIA_1-0_WR05_Aug2008.txt"
        with zipfile.ZipFile(archive_path) as archive:
            with archive.open(table) as source:
                reader = csv.DictReader(io.TextIOWrapper(source, encoding="latin1", newline=""), delimiter="\t")
                for row_num, r in enumerate(reader, 2):
                    if r["MSW05_Family"] != "Felidae":
                        continue
                    name = r["MSW05_Binomial"]
                    for field in PANTHERIA_FIELDS:
                        emit("PanTHERIA", table, row_num, name, field, r[field])
    report = {"candidateValues": counts["EltonTraits"] + counts["PanTHERIA"],
              "bySource": {k: counts[k] for k in ("EltonTraits", "PanTHERIA")},
              "missingValuesSkipped": counts["missing_values_skipped"],
              "matchStatusValues": dict(sorted(matches.items())),
              "approvedValues": 0,
              "note": "-999 is missing in PanTHERIA; units only copied from column suffix; imputation, context and source references still require review"}
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
