"""Map MDD distribution place names to stable region codes, preserving qualifiers."""
import csv
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
INPUT = ROOT / "data/interim/mdd/v2.5/country_distribution.csv"
OUTPUT = ROOT / "data/interim/mdd/v2.5/region_distribution.csv"
REPORT = ROOT / "reports/mdd-region-normalization.json"


def main():
    config = json.loads((ROOT / "config/mdd-region-codes.json").read_text())
    mapping = config["mapping"]
    with INPUT.open(encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    observed = {r["countryName"] for r in rows}
    if observed != set(mapping):
        raise RuntimeError(f"Region mapping drift: missing {sorted(observed - set(mapping))}, stale {sorted(set(mapping) - observed)}")
    output = []
    seen = set()
    for r in rows:
        code = mapping[r["countryName"]]
        key = (r["mddId"], code)
        if key in seen:
            raise RuntimeError(f"Duplicate region claim: {key}")
        seen.add(key)
        output.append({**r, "regionCode": code,
                       "regionCodeSystem": "CLDR_REGION" if code == "XK" else "ISO_3166_1_ALPHA2"})
    with OUTPUT.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(output[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(output)
    quals = Counter(r["presenceQualifier"] for r in output)
    report = {"claims": len(output), "distinctSourceNames": len(observed),
              "distinctRegionCodes": len({r["regionCode"] for r in output}),
              "qualifierCounts": dict(quals), "specialCodeCounts": {"XK": sum(r["regionCode"] == "XK" for r in output)},
              "note": "Region code is not a sovereignty claim; uncertain MDD claims remain uncertain"}
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
