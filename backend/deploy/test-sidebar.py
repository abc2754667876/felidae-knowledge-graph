#!/usr/bin/env python3
"""Read-only sidebar acceptance checks against the approved public CSV baseline."""
import csv
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

BASE = (sys.argv[1] if len(sys.argv) > 1 else "https://felidae-api.zhuanzhugk.com").rstrip("/")
PACKAGE = Path(__file__).resolve().parents[2] / "data-pipeline/exports/neo4j-preimport/public"
checks = 0


def request(path, params=None, status=200, method="GET"):
    global checks
    url = BASE + path + ("?" + urlencode(params) if params else "")
    try:
        response = urlopen(Request(url, method=method), timeout=15)
    except HTTPError as exc:
        response = exc
    with response:
        body = response.read()
        assert response.status == status, (url, response.status, body)
        assert "application/json" in response.headers["Content-Type"]
        checks += 1
        if method == "HEAD":
            assert not body
            return
        value = json.loads(body)
        if status != 200:
            assert value["error"]["code"] == {400: "invalid_parameter", 404: "not_found", 405: "method_not_allowed"}[status]
            if status == 405:
                assert response.headers["Allow"] == "GET, HEAD"
            return
        return value["data"]


def listing(path, **params):
    first = request(path, dict(params, pageSize=100))
    items = first["items"]
    for page in range(2, (first["page"]["total"] + 99) // 100 + 1):
        more = request(path, dict(params, page=page, pageSize=100))
        assert more["page"]["total"] == first["page"]["total"]
        items += more["items"]
    assert len(items) == first["page"]["total"]
    return items


def table(folder, name):
    with (PACKAGE / folder / (name + ".csv")).open() as handle:
        return list(csv.DictReader(handle))


nodes = {}
for kind in ("Family", "Subfamily", "Genus", "Species", "Region", "ConservationStatus"):
    for row in table("nodes", kind):
        nodes[row["id"]] = dict(json.loads(row["propertiesJson"]), id=row["id"])
parents = {r["sourceId"]: r["targetId"] for r in table("relationships", "CHILD_OF")}
distributions = defaultdict(set)
for row in table("relationships", "REPORTED_IN"):
    distributions[row["sourceId"]].add((row["targetId"], json.loads(row["propertiesJson"])["presenceQualifier"]))
statuses = {}
for row in table("nodes", "Statement"):
    p = json.loads(row["propertiesJson"])
    if p.get("predicate") == "reportedConservationStatus":
        # Statement targets are joined below through structural relationships.
        statuses[row["id"]] = p
subjects = {r["sourceId"]: r["targetId"] for r in table("relationships", "SUBJECT") if r["sourceId"] in statuses}
objects = {r["sourceId"]: r["targetId"] for r in table("relationships", "OBJECT") if r["sourceId"] in statuses}
status_by_species = {subjects[sid]: nodes[objects[sid]]["code"] for sid in statuses}


def path_ids(tid):
    result = []
    while tid in parents:
        tid = parents[tid]
        result.insert(0, tid)
    return result


species = [n for n in nodes.values() if n.get("rank") == "species"]
high = sorted((n for n in nodes.values() if n.get("rank") in {"family", "subfamily", "genus"}), key=lambda n: n["id"])
for taxon in high:
    tid = taxon["id"]
    path = "/api/v1/taxa/" + quote(tid, safe="")
    descendants = [n for n in nodes.values() if n.get("rank") and tid in path_ids(n["id"])]
    members_all = [n for n in descendants if n["rank"] == "species"]
    detail = request(path)
    assert [t["id"] for t in detail["taxonomyPath"]] == path_ids(tid)
    for child in detail["children"]:
        expected = sum(n["id"] == child["id"] or child["id"] in path_ids(n["id"]) for n in members_all)
        assert child["speciesCount"] == expected
    evidence = listing(path + "/evidence")
    assert evidence and all((e["releaseId"] == "mdd:2.5" or e["releaseId"].startswith("localization:zh-")) for e in evidence)
    assert any(e["predicate"] == "scientificName" for e in evidence)
    for domestic in (True, False):
        params = {"includeDomestic": str(domestic).lower()}
        members = [n for n in members_all if domestic or n.get("isDomestic") is False]
        expected_ids = [n["id"] for n in sorted(members, key=lambda n: (n["scientificName"], n["id"]))]
        stats = request(path + "/stats", params)
        counts = stats["counts"]
        assert stats["includeDomestic"] is domestic
        assert counts["species"] == len(members)
        assert counts["genera"] == sum(n["rank"] == "genus" for n in descendants)
        assert counts["subfamilies"] == sum(n["rank"] == "subfamily" for n in descendants)
        assert counts["wildSpecies"] == sum(n.get("isDomestic") is False for n in members)
        assert counts["domesticSpecies"] == sum(n.get("isDomestic") is True for n in members)
        assert counts["unknownDomesticSpecies"] == sum(n.get("isDomestic") is None for n in members)
        expected_status = Counter(status_by_species[n["id"]] for n in members)
        assert {g["code"]: g["speciesCount"] for g in stats["reportedStatusCounts"] if g["speciesCount"]} == expected_status
        assert stats["missingReportedStatusCount"] == 0
        assert sum(g["speciesCount"] for g in stats["speciesByChild"]) == len(members)
        items = listing(path + "/species", **params, include="reportedStatus,regionsSummary")
        assert [n["id"] for n in items] == expected_ids
        for item in items:
            original = nodes[item["id"]]
            assert item["genus"]["id"] == parents[item["id"]]
            assert item["subfamily"]["id"] == parents[parents[item["id"]]]
            assert item["reportedStatus"]["code"] == status_by_species[item["id"]]
            assert item["reportedStatus"]["sourceSnapshot"] == "IUCN 2025-2 via MDD"
            dist = distributions[item["id"]]
            summary = item["regionsSummary"]
            countries = {rid for rid, _ in dist if nodes[rid]["kind"] == "country"}
            assert summary["countryCount"] == len(countries)
            for presence, key in (("reported", "reportedCountryCount"), ("uncertain", "uncertainCountryCount")):
                assert summary[key] == len({rid for rid, p in dist if rid in countries and p == presence})
            assert {r["id"] for r in summary["continents"]} == {rid for rid, _ in dist if nodes[rid]["kind"] == "continent"}
        empty = request(path + "/species", dict(params, page=10000))
        assert empty["items"] == [] and empty["page"]["total"] == len(members)
    expected_regions = defaultdict(lambda: defaultdict(set))
    for member in members_all:
        for rid, presence in distributions[member["id"]]:
            expected_regions[rid][presence].add(member["id"])
    for presence in ("all", "reported", "uncertain"):
        regions = listing(path + "/regions", presence=presence)
        expected = {rid: vals for rid, vals in expected_regions.items() if presence == "all" or vals[presence]}
        assert {r["region"]["id"] for r in regions} == expected.keys()
        for region in regions:
            vals = expected[region["region"]["id"]]
            reported = vals["reported"] if presence in {"all", "reported"} else set()
            uncertain = vals["uncertain"] if presence in {"all", "uncertain"} else set()
            assert region["reportedSpeciesCount"] == len(reported)
            assert region["uncertainSpeciesCount"] == len(uncertain)
            assert region["speciesCount"] == len(reported | uncertain)

# Root-level filter combinations and grouped region pagination.
root_path = "/api/v1/taxa/" + quote(next(n["id"] for n in high if n["rank"] == "family"), safe="")
country_rows = listing(root_path + "/regions", kind="country", includeDomestic="false")
expected_country_ids = {rid for n in species if n.get("isDomestic") is False for rid, _ in distributions[n["id"]] if nodes[rid]["kind"] == "country"}
assert {r["region"]["id"] for r in country_rows} == expected_country_ids
assert request(root_path + "/regions", {"kind": "country", "includeDomestic": "false", "pageSize": 1})["items"] == country_rows[:1]
assert request(root_path + "/regions", {"kind": "country", "includeDomestic": "false", "pageSize": 1, "page": 2})["items"] == country_rows[1:2]
assert request(root_path + "/regions", {"page": 10000})["items"] == []
assert listing(root_path + "/species", regionId="missing") == []
root_evidence = listing(root_path + "/evidence")
assert request(root_path + "/evidence", {"pageSize": 1})["items"] == root_evidence[:1]
assert listing(root_path + "/evidence", predicate="reportedConservationStatus") == []

for original in species:
    path = "/api/v1/species/" + quote(original["id"], safe="")
    detail = request(path)
    for field in ("taxonomyNotes", "subspeciesRaw"):
        assert detail[field] == original.get(field)
    assert detail["aliases"] == sorted(set(original.get("aliases", [])))
    point = original.get("typeLocalityPoint")
    assert detail["typeLocalityPoint"] == ({"longitude": point[0], "latitude": point[1]} if point else None)

sample = "/api/v1/taxa/" + quote(high[0]["id"], safe="")
full = listing(sample + "/species", include="reportedStatus,regionsSummary")
assert request(sample + "/species", {"pageSize": 1, "include": "reportedStatus,regionsSummary"})["items"] == full[:1]
assert request(sample + "/species", {"pageSize": 1, "page": 2, "include": "reportedStatus,regionsSummary"})["items"] == full[1:2]
filtered = listing(sample + "/species", regionId="iso3166:CN", presence="uncertain")
assert {n["id"] for n in filtered} == {n["id"] for n in species if ("iso3166:CN", "uncertain") in distributions[n["id"]]}
for kind in ("stats", "species", "regions", "evidence"):
    path = sample + "/" + kind
    request(path, {"unknown": "x"}, status=400)
    request(path, method="POST", status=405)
    request(path, method="HEAD")
    request(path + "?includeDomestic=true&includeDomestic=false", status=400)
    for tid in ("missing", species[0]["id"]):
        request("/api/v1/taxa/" + quote(tid, safe="") + "/" + kind, status=404)
for query in ({"include": ""}, {"include": "reportedStatus,reportedStatus"}, {"pageSize": 101}, {"regionId": " "}):
    request(sample + "/species", query, status=400)
for field in ("taxonomyNotes", "subspeciesRaw", "typeLocalityPoint"):
    sample_species = next(n for n in species if n.get(field))
    evidence = listing("/api/v1/species/" + quote(sample_species["id"], safe="") + "/evidence", predicate=field)
    assert evidence and all(e["predicate"] == field for e in evidence)
print(f"通过 {checks} 项侧边栏检查：{len(high)} 个高阶分类、{len(species)} 个物种；分类计数、状态、分布、详情、来源与分页均与公开数据包一致。", flush=True)
