"""Clean the fixed MDD v2.5 Felidae slice without changing source facts."""
import csv
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "data/raw/mdd/v2.5/Felidae_v2.5_unmodified_rows.csv"
OUTPUT = ROOT / "data/interim/mdd/v2.5"
REPORT = ROOT / "reports/mdd-cleaning.json"
MISSING = {"", "NA", "N/A"}


def clean(value):
    value = (value or "").strip()
    return "" if value in MISSING else value


def write_csv(path, fields, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def main():
    with SOURCE.open(encoding="utf-8-sig", newline="") as f:
        raw = list(csv.DictReader(f))
    if len(raw) != 46 or len({r["id"] for r in raw}) != 46:
        raise RuntimeError("MDD Felidae baseline or unique IDs changed")
    species, distribution = [], []
    issue_counts = Counter()
    for r in raw:
        if r["family"] != "Felidae" or not r["sciName"] or r["domestic"] not in {"0", "1"} or r["extinct"] not in {"0", "1"}:
            raise RuntimeError(f"Invalid taxonomy row: {r['id']}")
        status_raw = clean(r["iucnStatus"])
        status = status_raw.split(" (as ", 1)[0] if status_raw else ""
        status_as = status_raw.split(" (as ", 1)[1].removesuffix(")") if " (as " in status_raw else ""
        species.append({"mddId": r["id"], "scientificName": r["sciName"].replace("_", " "),
                        "scientificNameRaw": r["sciName"], "commonNameEn": clean(r["mainCommonName"]),
                        "family": r["family"], "subfamily": clean(r["subfamily"]), "genus": r["genus"],
                        "isDomestic": r["domestic"], "isExtinct": r["extinct"],
                        "mddStatusRaw": status_raw, "mddStatusCode": status,
                        "mddStatusAsName": status_as, "subspeciesRaw": clean(r["subspecies"])})
        if status_as:
            issue_counts["status_under_other_name"] += 1
        if not clean(r["subspecies"]):
            issue_counts["subspecies_missing"] += 1
        countries = clean(r["countryDistribution"])
        if countries == "Domesticated":
            issue_counts["domesticated_distribution_not_country"] += 1
        elif countries:
            for token in countries.split("|"):
                token = token.strip()
                if not token:
                    issue_counts["empty_country_token"] += 1
                    continue
                uncertain = token.endswith("?")
                distribution.append({"mddId": r["id"], "countryNameRaw": token,
                                     "countryName": token.rstrip("?").strip(),
                                     "presenceQualifier": "uncertain" if uncertain else "reported"})
                if uncertain:
                    issue_counts["uncertain_country"] += 1
    if len({x["genus"] for x in species}) != 14 or len({x["subfamily"] for x in species}) != 2:
        raise RuntimeError("MDD genus/subfamily baseline changed")
    write_csv(OUTPUT / "species.csv", list(species[0]), species)
    write_csv(OUTPUT / "country_distribution.csv", list(distribution[0]), distribution)
    report = {"source": str(SOURCE.relative_to(ROOT)), "species": len(species),
              "wild": sum(x["isDomestic"] == "0" for x in species),
              "domestic": sum(x["isDomestic"] == "1" for x in species),
              "genera": 14, "subfamilies": 2, "countryClaims": len(distribution),
              "issues": dict(sorted(issue_counts.items()))}
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
