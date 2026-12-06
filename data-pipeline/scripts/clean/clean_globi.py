"""Filter GloBI interaction candidates without asserting prey relationships."""
import csv
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "data/raw/globi/mdd-v2.5-eats-candidates"
OUTPUT = ROOT / "data/interim/globi/mdd-v2.5-eats-candidates/candidates.csv"
REPORT = ROOT / "reports/globi-cleaning.json"
FIELDS = ["mddId", "mddName", "sourceName", "sourceExternalId", "sourceMatchStatus",
          "interactionType", "targetName", "targetExternalId", "targetPath", "targetGranularity",
          "studyTitle", "reviewStatus", "reviewReasons", "rawFile", "rawRow"]


def main():
    with (ROOT / "data/interim/mdd/v2.5/species.csv").open(encoding="utf-8", newline="") as f:
        species = {r["mddId"]: r for r in csv.DictReader(f)}
    counts, reasons = Counter(), Counter()
    seen = set()
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=FIELDS, lineterminator="\n")
        writer.writeheader()
        for path in sorted(SOURCE.glob("mdd-*.json")):
            mid = path.stem.removeprefix("mdd-")
            if mid not in species:
                raise RuntimeError(f"Unknown MDD ID: {mid}")
            data = json.loads(path.read_text())
            for idx, raw in enumerate(data["data"], 1):
                x = dict(zip(data["columns"], raw))
                source = x.get("source_taxon_name") or ""
                target = x.get("target_taxon_name") or ""
                kind = x.get("interaction_type") or ""
                why = []
                if kind not in {"eats", "preysOn"}:
                    why.append("not_predation_interaction")
                if source != species[mid]["scientificName"]:
                    why.append("source_name_concept_review")
                if not target or not x.get("target_taxon_external_id"):
                    why.append("target_identity_missing")
                if not x.get("study_title"):
                    why.append("study_reference_missing")
                # A binomial-shaped name is a candidate, not proof of taxonomic rank.
                granularity = "binomial_candidate" if len(target.split()) == 2 else "broader_or_unresolved"
                if granularity != "binomial_candidate":
                    why.append("target_granularity_review")
                if not why:
                    why.append("source_and_rights_review")
                status = "excluded" if "not_predation_interaction" in why else "review"
                signature = (mid, source, kind, x.get("target_taxon_external_id"), target)
                if signature in seen:
                    why.append("duplicate_candidate_signature")
                seen.add(signature)
                row = {"mddId": mid, "mddName": species[mid]["scientificName"], "sourceName": source,
                       "sourceExternalId": x.get("source_taxon_external_id") or "",
                       "sourceMatchStatus": "exact_name" if source == species[mid]["scientificName"] else "review",
                       "interactionType": kind, "targetName": target,
                       "targetExternalId": x.get("target_taxon_external_id") or "",
                       "targetPath": x.get("target_taxon_path") or "", "targetGranularity": granularity,
                       "studyTitle": x.get("study_title") or "", "reviewStatus": status,
                       "reviewReasons": "|".join(sorted(why)), "rawFile": path.name, "rawRow": idx}
                writer.writerow(row)
                counts[status] += 1
                reasons.update(why)
    report = {"inputRows": sum(counts.values()), "statusCounts": dict(counts),
              "reasonCounts": dict(sorted(reasons.items())),
              "approvedPreyRelations": 0,
              "note": "GloBI API rows lack study_title and per-record rights evidence; candidates are not published facts"}
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
