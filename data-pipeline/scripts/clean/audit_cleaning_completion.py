"""Check the implemented cleaning scope and list remaining scientific/release blockers."""
import csv
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REPORT = ROOT / "reports/cleaning-completion.json"


def report(name):
    return json.loads((ROOT / "reports" / name).read_text())


def row_count(path):
    with (ROOT / path).open(encoding="utf-8", newline="") as f:
        return sum(1 for _ in csv.DictReader(f))


def main():
    mdd = report("mdd-cleaning.json")
    mdd_aux = report("mdd-auxiliary-cleaning.json")
    regions = report("mdd-region-normalization.json")
    mapping = report("taxon-mapping.json")
    wikidata = report("wikidata-cleaning.json")
    wd_claims = report("wikidata-claims-audit.json")
    gbif = report("gbif-cleaning.json")
    gbif_release = report("gbif-release-audit.json")
    collision = report("gbif-collision-audit.json")
    iucn = report("iucn-index-validation.json")
    iucn_aligned = report("iucn-alias-alignment.json")
    status_projection = report("conservation-status-projection.json")
    globi = report("globi-cleaning.json")
    traits = report("traits-cleaning.json")
    trait_inventory = report("trait-field-inventory.json")
    core_path = ROOT / "data/processed/mdd-v2.5-core/manifest.json"
    core = json.loads(core_path.read_text())
    if core["counts"] != {"taxa": 63, "family": 1, "subfamilies": 2, "genera": 14, "species": 46, "regionClaims": 756}:
        raise RuntimeError("Core release counts differ")
    for filename, digest in core["files"].items():
        if hashlib.sha256((core_path.parent / filename).read_bytes()).hexdigest() != digest:
            raise RuntimeError(f"Core release checksum differs: {filename}")
    if not (mdd["species"] == mapping["mddSpecies"] == wikidata["mddSpecies"] == iucn["speciesIndexRows"] == 46):
        raise RuntimeError("Species counts disagree")
    if mdd_aux["species"] != 46 or mdd_aux["subspeciesTextRows"] != 24:
        raise RuntimeError("MDD auxiliary count differs")
    if wd_claims["species"] != 46:
        raise RuntimeError("Wikidata claim inventory count differs")
    if iucn_aligned["alignedLatestGlobal"] != iucn["directLatestGlobalAssessments"] + iucn_aligned["approvedAliasNameChange"]:
        raise RuntimeError("IUCN aligned assessment count differs")
    if status_projection["species"] != 46 or status_projection["projectionClasses"]["formal_iucn_global"] != iucn_aligned["alignedLatestGlobal"]:
        raise RuntimeError("Conservation status projection count differs")
    if regions["claims"] != mdd["countryClaims"] or row_count("data/interim/mdd/v2.5/region_distribution.csv") != regions["claims"]:
        raise RuntimeError("MDD region claims disagree")
    if gbif["inputRecords"] != sum(gbif["qualityClasses"].values()) or gbif["inputRecords"] != 780569:
        raise RuntimeError("GBIF counts disagree")
    for quality, count in gbif["qualityClasses"].items():
        if sum(gbif_release["licensesByQuality"][quality].values()) != count:
            raise RuntimeError(f"GBIF license partition differs: {quality}")
    if sum(collision["recordsByKey"].values()) != gbif["reasonCounts"]["taxon_ambiguous"]:
        raise RuntimeError("GBIF collision count differs")
    if globi["inputRows"] != sum(globi["statusCounts"].values()) or traits["candidateValues"] != sum(traits["bySource"].values()):
        raise RuntimeError("Ecology candidate counts disagree")
    if trait_inventory["totalCandidateCells"] != sum(trait_inventory["presentCellCounts"].values()):
        raise RuntimeError("Trait field inventory count differs")
    blockers = {
        "taxonAndNameReviewSpecies": report("taxon-review.json")["queueRows"],
        "gbifAmbiguousOccurrenceRecords": gbif["reasonCounts"]["taxon_ambiguous"],
        "wildSpeciesWithoutAlignedIucnAssessment": iucn_aligned["wildWithoutAlignedAssessment"],
        "wikidataChineseNameCandidatesAwaitingReview": wikidata["chineseLabelCandidates"],
        "globiPredationCandidatesAwaitingEvidenceRightsReview": globi["statusCounts"]["review"],
        "traitValuesAwaitingContextReview": traits["candidateValues"],
        "gbifQualityAcceptedButPublicationUnapproved": gbif["qualityClasses"]["accepted"],
    }
    result = {"implementedScopeValidationPassed": True, "sourceTriageComplete": True,
              "coreMddReleaseReady": True,
              "overallDataCleaningComplete": False,
              "inputCoverage": {"mddSpecies": 46, "mddRegionClaims": regions["claims"],
                                "gbifOccurrences": gbif["inputRecords"], "iucnSpeciesIndex": iucn["speciesIndexRows"],
                                "iucnAlignedAssessments": iucn_aligned["alignedLatestGlobal"],
                                "globiInteractions": globi["inputRows"], "selectedTraitValues": traits["candidateValues"],
                                "allTraitCandidateCells": trait_inventory["totalCandidateCells"]},
              "remainingReview": blockers,
              "additionalScope": ["MDD subspecies text remains unparsed into validated taxa; type localities and notes are separated but not promoted to graph facts",
                                  "Wikidata non-name claims are inventoried but media rights and taxon concepts are not approved",
                                  "EltonTraits and PanTHERIA fields are inventoried; fields outside the selected first-pass set still lack semantic normalization"],
              "reason": "The implemented scope validates, but taxonomic concepts, ecological evidence, numerical context, publication rights and remaining source fields need further work"}
    REPORT.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
