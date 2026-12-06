"""Publish the source-backed MDD taxonomy and region subset after cleaning."""
import csv
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "data/processed/mdd-v2.5-core"
DOI = "10.5281/zenodo.21654811"


def read(path):
    with path.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def write(path, fields, rows):
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    species = read(ROOT / "data/interim/mdd/v2.5/species.csv")
    regions = read(ROOT / "data/interim/mdd/v2.5/region_distribution.csv")
    if len(species) != 46 or len(regions) != 756:
        raise RuntimeError("Cleaned MDD baseline changed")
    genera = {}
    subfamilies = set()
    for s in species:
        if s["genus"] in genera and genera[s["genus"]] != s["subfamily"]:
            raise RuntimeError(f"Genus has multiple subfamilies: {s['genus']}")
        genera[s["genus"]] = s["subfamily"]
        subfamilies.add(s["subfamily"])
    taxa = [{"id": "mdd:v2.5:family:Felidae", "rank": "family", "scientificName": "Felidae",
             "parentId": "", "mddId": "", "commonNameEn": "", "isDomestic": ""}]
    for subfamily in sorted(subfamilies):
        taxa.append({"id": f"mdd:v2.5:subfamily:{subfamily}", "rank": "subfamily", "scientificName": subfamily,
                     "parentId": "mdd:v2.5:family:Felidae", "mddId": "", "commonNameEn": "", "isDomestic": ""})
    for genus, subfamily in sorted(genera.items()):
        taxa.append({"id": f"mdd:v2.5:genus:{genus}", "rank": "genus", "scientificName": genus,
                     "parentId": f"mdd:v2.5:subfamily:{subfamily}", "mddId": "", "commonNameEn": "", "isDomestic": ""})
    for s in sorted(species, key=lambda x: x["mddId"]):
        taxa.append({"id": f"mdd:v2.5:species:{s['mddId']}", "rank": "species",
                     "scientificName": s["scientificName"], "parentId": f"mdd:v2.5:genus:{s['genus']}",
                     "mddId": s["mddId"], "commonNameEn": s["commonNameEn"], "isDomestic": s["isDomestic"]})
    ids = {t["id"] for t in taxa}
    if len(ids) != len(taxa) or any(t["parentId"] and t["parentId"] not in ids for t in taxa):
        raise RuntimeError("Taxonomy ID or parent error")
    by_mid = {s["mddId"] for s in species}
    claims = [{"speciesId": f"mdd:v2.5:species:{r['mddId']}", "regionCode": r["regionCode"],
               "regionCodeSystem": r["regionCodeSystem"], "presenceQualifier": r["presenceQualifier"],
               "sourceRegionName": r["countryNameRaw"], "sourceDoi": DOI} for r in regions]
    if any(r["mddId"] not in by_mid for r in regions):
        raise RuntimeError("Region claim refers to unknown species")
    OUT.mkdir(parents=True, exist_ok=True)
    taxon_path, claim_path = OUT / "taxa.csv", OUT / "region_claims.csv"
    write(taxon_path, list(taxa[0]), taxa)
    write(claim_path, list(claims[0]), claims)
    manifest = {"release": "mdd-v2.5-core", "source": "Mammal Diversity Database v2.5",
                "sourceDoi": DOI, "license": "CC BY 4.0", "attribution": "Mammal Diversity Database, American Society of Mammalogists",
                "modifications": "Felidae extraction, field cleanup, stable taxon IDs, region code mapping; uncertain distribution preserved",
                "sourceFileSha256": sha(ROOT / "data/raw/mdd/v2.5/MDD_v2.5_6904species.csv"),
                "counts": {"taxa": len(taxa), "family": 1, "subfamilies": len(subfamilies), "genera": len(genera),
                           "species": len(species), "regionClaims": len(claims)},
                "files": {taxon_path.name: sha(taxon_path), claim_path.name: sha(claim_path)},
                "scope": "MDD taxonomy and source-reported country/territory distribution only; no GBIF point, IUCN assessment, Wikidata name, GloBI relation or trait candidate"}
    (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(manifest["counts"], ensure_ascii=False))


if __name__ == "__main__":
    main()
