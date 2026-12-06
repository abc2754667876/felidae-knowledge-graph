"""Build local join-ready IUCN indexes from verified raw responses.

Only exact MDD scientific-name matches with a latest global assessment enter
the direct index. Historical-name candidates remain separate and unaligned.
"""
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data/raw"


def write_csv(path, rows, fields):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def main():
    report = json.loads((ROOT / "reports/iucn-collection.json").read_text())
    if report["failures"]:
        raise RuntimeError("IUCN collection has failures")
    version = report["redListVersion"]
    folder = RAW / "iucn" / version
    output = ROOT / "data/interim/iucn" / version
    assessments, threats, habitats, actions = [], [], [], []
    for item in report["taxonLookups"]:
        base = {"mddId": item["mddId"], "mddName": item["mddName"],
                "iucnTaxonName": item.get("iucnTaxonName", ""), "iucnSisId": item.get("iucnSisId", ""),
                "redListVersion": version}
        # IUCN may repeat one assessment once per scope in the taxon response.
        ids = sorted(set(item.get("latestGlobalIds", [])))
        if len(ids) > 1:
            raise RuntimeError(f"Multiple latest global assessments for {item['mddName']}")
        if not ids:
            assessments.append({**base, "matchStatus": "no_direct_latest_global_assessment"})
            continue
        aid = ids[0]
        detail = json.loads((folder / "assessments" / f"{aid}.json").read_text())
        if detail["taxon"]["scientific_name"] != item["mddName"]:
            raise RuntimeError(f"Scientific name mismatch for {aid}")
        if int(detail["assessment_id"]) != int(aid) or not detail.get("latest"):
            raise RuntimeError(f"Assessment identity mismatch for {aid}")
        if not any(str(s.get("code")) == "1" for s in detail.get("scopes", [])):
            raise RuntimeError(f"Assessment is not global: {aid}")
        assessment = {**base, "matchStatus": "direct_exact_name", "assessmentId": aid,
                      "assessmentDate": detail.get("assessment_date", ""),
                      "yearPublished": detail.get("year_published", ""),
                      "statusCode": (detail.get("red_list_category") or {}).get("code", ""),
                      "populationTrendCode": (detail.get("population_trend") or {}).get("code", ""),
                      "populationTrendEn": ((detail.get("population_trend") or {}).get("description") or {}).get("en", ""),
                      "sourceUrl": detail.get("url", ""), "citation": detail.get("citation", "")}
        assessments.append(assessment)
        source = {**base, "assessmentId": aid, "sourceUrl": detail.get("url", "")}
        for value in detail.get("threats") or []:
            threats.append({**source, "code": value.get("code", ""),
                            "descriptionEn": (value.get("description") or {}).get("en", ""),
                            "timing": value.get("timing", ""), "scope": value.get("scope", "")})
        for value in detail.get("habitats") or []:
            habitats.append({**source, "code": value.get("code", ""),
                             "descriptionEn": (value.get("description") or {}).get("en", ""),
                             "suitability": value.get("suitability", ""), "season": value.get("season", "")})
        for value in detail.get("conservation_actions") or []:
            actions.append({**source, "code": value.get("code", ""),
                            "descriptionEn": (value.get("description") or {}).get("en", "")})
    write_csv(output / "latest_global_assessments.csv", assessments,
              ["mddId", "mddName", "iucnTaxonName", "iucnSisId", "redListVersion", "matchStatus",
               "assessmentId", "assessmentDate", "yearPublished", "statusCode", "populationTrendCode",
               "populationTrendEn", "sourceUrl", "citation"])
    fields = ["mddId", "mddName", "iucnTaxonName", "iucnSisId", "redListVersion", "assessmentId", "sourceUrl"]
    write_csv(output / "latest_global_threats.csv", threats, fields + ["code", "descriptionEn", "timing", "scope"])
    write_csv(output / "latest_global_habitats.csv", habitats, fields + ["code", "descriptionEn", "suitability", "season"])
    write_csv(output / "latest_global_conservation_actions.csv", actions, fields + ["code", "descriptionEn"])
    print(json.dumps({"assessments": len(assessments), "directLatestGlobal": sum(x.get("matchStatus") == "direct_exact_name" for x in assessments),
                      "threatRows": len(threats), "habitatRows": len(habitats), "actionRows": len(actions)}))


if __name__ == "__main__":
    main()
