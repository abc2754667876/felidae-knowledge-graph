"""Build reviewable MDD-to-source taxon candidates; never merge synonyms automatically."""
import csv
import json
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data/interim/taxon-mapping/v2.5"
REPORT = ROOT / "reports/taxon-mapping.json"


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def main():
    species = read_csv(ROOT / "data/interim/mdd/v2.5/species.csv")
    if len(species) != 46:
        raise RuntimeError("Run clean_mdd.py first")
    gbif = {x["mddId"]: x["response"] for x in json.loads((ROOT / "data/raw/gbif/mdd-v2.5-match/responses.json").read_text())}
    decisions = json.loads((ROOT / "config/taxon-decisions-v2.5.json").read_text())
    mdd_raw = {r["id"]: r for r in read_csv(ROOT / "data/raw/mdd/v2.5/Felidae_v2.5_unmodified_rows.csv")}
    plan = json.loads((ROOT / "reports/gbif-download-plan.json").read_text())
    planned = {x["mddId"]: x["taxonKey"] for x in plan["included"]}
    wd = json.loads((ROOT / "data/raw/wikidata/mdd-v2.5-match/sparql-results.json").read_text())
    qids = defaultdict(set)
    for item in wd["results"]["bindings"]:
        qids[item["name"]["value"]].add(item["item"]["value"].rsplit("/", 1)[-1])
    entities = json.loads((ROOT / "data/raw/wikidata/mdd-v2.5-match/entities-1.json").read_text())["entities"]
    iucn_path = ROOT / "data/interim/iucn/2026-2/latest_global_assessments.csv"
    iucn = {r["mddId"]: r for r in read_csv(iucn_path)} if iucn_path.exists() else {}
    if iucn and len(iucn) != 46:
        raise RuntimeError("IUCN index does not cover all MDD rows")
    rows = []
    for s in species:
        mid, name = s["mddId"], s["scientificName"]
        g = gbif[mid]
        key = str(g.get("speciesKey") or "")
        gbif_status = "auto_exact_accepted" if (g.get("matchType") == "EXACT" and g.get("status") == "ACCEPTED"
                                                and g.get("rank") == "SPECIES" and g.get("canonicalName") == name
                                                and planned.get(mid) == key) else "review"
        if not key:
            gbif_status = "unmatched"
        decision = decisions["gbif"].get(mid)
        if gbif_status != "auto_exact_accepted" and not decision:
            raise RuntimeError(f"Missing GBIF review decision: {name}")
        if decision:
            if decision["expectedMatchedName"] != (g.get("canonicalName") or "") or decision["mddNoteContains"] not in mdd_raw[mid]["taxonomyNotes"]:
                raise RuntimeError(f"GBIF decision evidence changed: {name}")
            if decision["decision"] == "accept_name_change" and (not key or g.get("rank") != "SPECIES"):
                raise RuntimeError(f"Invalid approved GBIF name-change decision: {name}")
        gbif_decision = ({"accept_name_change": "approved_name_change", "hold_concept_split": "hold_concept_split",
                          "unmatched": "unmatched"}[decision["decision"]] if decision else "approved_exact_name")
        candidates = sorted(qids[name])
        wd_status = "single_name_candidate" if len(candidates) == 1 else "review"
        qid = candidates[0] if len(candidates) == 1 else ""
        zh = entities.get(qid, {}).get("labels", {}).get("zh", {}).get("value", "") if qid else ""
        ir = iucn.get(mid, {})
        iucn_decision = decisions["iucn"].get(mid)
        if iucn_decision and iucn_decision.get("mddNoteContains") and iucn_decision["mddNoteContains"] not in mdd_raw[mid]["taxonomyNotes"]:
            raise RuntimeError(f"IUCN decision evidence changed: {name}")
        rows.append({"mddId": mid, "mddName": name, "isDomestic": s["isDomestic"], "gbifSpeciesKey": key,
                     "gbifUsageKey": str(g.get("usageKey") or ""),
                     "gbifMatchedName": g.get("canonicalName") or "",
                     "gbifMatchType": g.get("matchType") or "",
                     "gbifTaxonomicStatus": g.get("status") or "",
                     "gbifMappingStatus": gbif_status, "gbifDecisionStatus": gbif_decision,
                     "wikidataQidCandidates": "|".join(candidates),
                     "wikidataMappingStatus": wd_status, "wikidataNameZhCandidate": zh,
                     "iucnTaxonName": ir.get("iucnTaxonName", ""),
                     "iucnSisId": ir.get("iucnSisId", ""),
                     "iucnAssessmentId": ir.get("assessmentId", ""),
                     "iucnMappingStatus": ir.get("matchStatus", "not_collected"),
                     "iucnDecisionStatus": iucn_decision["decision"] if iucn_decision else ir.get("matchStatus", "not_collected")})
    if set(decisions["gbif"]) != {r["mddId"] for r in rows if r["gbifMappingStatus"] != "auto_exact_accepted"}:
        raise RuntimeError("GBIF decision set does not match current review candidates")
    if iucn and set(decisions["iucn"]) != {r["mddId"] for r in rows if r["iucnMappingStatus"] != "direct_exact_name"}:
        raise RuntimeError("IUCN decision set does not match current missing direct assessments")
    OUT.mkdir(parents=True, exist_ok=True)
    with (OUT / "candidates.csv").open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    report = {"mddSpecies": len(rows),
              "gbifExactAccepted": sum(r["gbifMappingStatus"] == "auto_exact_accepted" for r in rows),
              "gbifReview": sum(r["gbifMappingStatus"] == "review" for r in rows),
              "gbifUnmatched": sum(r["gbifMappingStatus"] == "unmatched" for r in rows),
              "gbifApprovedNameChanges": sum(r["gbifDecisionStatus"] == "approved_name_change" for r in rows),
              "gbifHeldConceptSplits": sum(r["gbifDecisionStatus"] == "hold_concept_split" for r in rows),
              "wikidataSingleNameCandidates": sum(r["wikidataMappingStatus"] == "single_name_candidate" for r in rows),
              "wikidataZhCandidates": sum(bool(r["wikidataNameZhCandidate"]) for r in rows),
              "iucnDirect": sum(r["iucnMappingStatus"] == "direct_exact_name" for r in rows),
              "iucnApprovedAliasNameChanges": sum(r["iucnDecisionStatus"] == "accept_alias_name_change" for r in rows),
              "iucnIndexAvailable": bool(iucn),
              "note": "Candidate IDs and Chinese names require concept/name review before publication"}
    REPORT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
