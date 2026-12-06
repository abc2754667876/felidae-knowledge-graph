"""Aggregate verbatim names for GBIF species keys shared by MDD concepts."""
import csv
import io
import json
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "reports/gbif-collision-names.csv"
REPORT = ROOT / "reports/gbif-collision-audit.json"


def main():
    with (ROOT / "data/interim/taxon-mapping/v2.5/candidates.csv").open(encoding="utf-8", newline="") as f:
        mapping = list(csv.DictReader(f))
    by_key = defaultdict(list)
    for r in mapping:
        if r["gbifSpeciesKey"]:
            by_key[r["gbifSpeciesKey"]].append(r["mddName"])
    collisions = {k: sorted(v) for k, v in by_key.items() if len(v) > 1}
    download = json.loads((ROOT / "reports/gbif-full-download.json").read_text())
    name_counts, candidate_counts, total = Counter(), Counter(), Counter()
    with zipfile.ZipFile(ROOT / download["archivePath"]) as archive:
        name = next(n for n in archive.namelist() if n.endswith(".csv"))
        with archive.open(name) as stream:
            for row in csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig", newline=""), delimiter="\t"):
                key = row["speciesKey"]
                if key not in collisions:
                    continue
                raw = row["verbatimScientificName"].strip()
                name_counts[(key, raw)] += 1
                total[key] += 1
                candidates = [n for n in collisions[key] if raw == n or raw.startswith(n + " ") or raw.startswith(n + " (")]
                candidate_counts[(key, candidates[0] if len(candidates) == 1 else "unresolved")] += 1
    with OUTPUT.open("w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(["gbifSpeciesKey", "verbatimScientificName", "recordCount", "mddNameCandidates"])
        for (key, raw), count in sorted(name_counts.items()):
            candidates = [n for n in collisions[key] if raw == n or raw.startswith(n + " ") or raw.startswith(n + " (")]
            writer.writerow([key, raw, count, "|".join(candidates)])
    report = {"collisionKeys": collisions, "recordsByKey": dict(sorted(total.items())),
              "verbatimNameCandidateCounts": {k: dict(sorted((name, count) for (key, name), count in candidate_counts.items() if key == k)) for k in sorted(collisions)},
              "note": "Verbatim names are evidence for manual concept review, not automatic MDD assignments"}
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"collisionKeys": len(collisions), "records": sum(total.values()), "verbatimPatterns": len(name_counts)}))


if __name__ == "__main__":
    main()
