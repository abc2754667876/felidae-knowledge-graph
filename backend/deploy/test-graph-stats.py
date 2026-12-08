#!/usr/bin/env python3
"""Read-only live contract checks for section 3.4, using Python stdlib only."""
import json
import sys
from urllib.error import HTTPError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

BASE = (sys.argv[1] if len(sys.argv) > 1 else "https://felidae-api.zhuanzhugk.com").rstrip("/")
checks = 0


def request(path, params=None, status=200, code=None, method="GET"):
    global checks
    url = BASE + path + ("?" + urlencode(params) if params else "")
    try:
        response = urlopen(Request(url, method=method), timeout=10)
    except HTTPError as exc:
        response = exc
    with response:
        assert response.status == status, (url, response.status, response.read())
        assert "application/json" in response.headers["Content-Type"]
        if method == "HEAD":
            assert not response.read()
            checks += 1
            return
        body = json.load(response)
        if code:
            assert body["error"]["code"] == code, (url, body)
        if status == 405:
            assert response.headers["Allow"] == "GET, HEAD"
    checks += 1
    return body.get("data", body)


def listing(path, **params):
    first = request(path, dict(params, pageSize=100))
    items = first["items"]
    for page in range(2, (first["page"]["total"] + 99) // 100 + 1):
        more = request(path, dict(params, pageSize=100, page=page))
        assert more["page"]["total"] == first["page"]["total"]
        items += more["items"]
    assert len(items) == first["page"]["total"]
    return items


species = listing("/api/v1/species", includeDomestic="true")
regions = listing("/api/v1/regions")
stats = request("/api/v1/stats")
counts = stats["counts"]
assert stats["taxonomyVersion"] == "MDD-2.5"
assert counts["species"] == len(species)
assert counts["wildSpecies"] == sum(s["isDomestic"] is False for s in species)
assert counts["domesticSpecies"] == sum(s["isDomestic"] is True for s in species)
assert counts["unknownDomesticSpecies"] == sum(s["isDomestic"] is None for s in species)
assert counts["countries"] == sum(r["kind"] == "country" for r in regions)
assert counts["continents"] == sum(r["kind"] == "continent" for r in regions)
expected_groups = {"genus": {}, "subfamily": {}}
family_ids = set()
distribution_count = uncertain_count = 0
for index, sp in enumerate(species):
    path = "/api/v1/species/" + quote(sp["id"], safe="")
    detail = request(path)
    taxonomy = detail["taxonomyPath"]
    for t in taxonomy:
        if t["rank"] == "family":
            family_ids.add(t["id"])
        if t["rank"] in expected_groups:
            group = expected_groups[t["rank"]].setdefault(t["id"], dict(t, speciesCount=0))
            group["speciesCount"] += 1
    distributions = listing(path + "/regions")
    graph = request(path + "/graph")
    assert graph == request(path + "/graph", {"include": "regions,taxonomy"})
    assert graph["centerId"] == sp["id"] and not graph["truncated"]
    assert len(graph["nodes"]) <= 200 and len(graph["edges"]) <= 256
    node_map = {n["id"]: n for n in graph["nodes"]}
    assert len(node_map) == len(graph["nodes"])
    expected_nodes = {sp["id"]: {"id": sp["id"], "type": "Species", "label": sp["displayName"]}}
    expected_edges = []
    child = sp["id"]
    for taxon in reversed(taxonomy):
        expected_nodes[taxon["id"]] = {"id": taxon["id"], "type": taxon["rank"].title(), "label": taxon["displayName"]}
        expected_edges.append({"source": child, "target": taxon["id"], "type": "CHILD_OF"})
        child = taxon["id"]
    taxonomy_graph = request(path + "/graph", {"include": "taxonomy"})
    assert taxonomy_graph["edges"] == expected_edges
    assert {n["id"]: n for n in taxonomy_graph["nodes"]} == expected_nodes
    region_edges = []
    for d in distributions:
        expected_nodes[d["id"]] = {"id": d["id"], "type": d["kind"].title(), "label": d["displayName"]}
        region_edges.append({"source": sp["id"], "target": d["id"], "type": "REPORTED_IN", "presenceQualifier": d["presenceQualifier"]})
        uncertain_count += d["presenceQualifier"] == "uncertain"
    assert node_map == expected_nodes
    assert graph["edges"] == expected_edges + region_edges
    region_graph = request(path + "/graph", {"include": "regions"})
    assert region_graph["edges"] == region_edges
    assert {n["id"] for n in region_graph["nodes"]} == {sp["id"]} | {d["id"] for d in distributions}
    assert all(e["source"] in node_map and e["target"] in node_map for e in graph["edges"])
    assert all(set(n) == {"id", "type", "label"} for n in graph["nodes"])
    distribution_count += len(distributions)
    if (index + 1) % 10 == 0:
        print(f"已核对 {index + 1}/{len(species)} 个物种子图", flush=True)
assert uncertain_count > 0
assert counts["families"] == len(family_ids)
for rank, field, count_field in (("genus", "speciesByGenus", "genera"), ("subfamily", "speciesBySubfamily", "subfamilies")):
    groups = sorted(expected_groups[rank].values(), key=lambda t: (t["scientificName"], t["id"]))
    assert stats[field] == groups
    assert counts[count_field] == len(groups)
    assert sum(g["speciesCount"] for g in groups) == counts["species"]
sample = "/api/v1/species/" + quote(species[0]["id"], safe="") + "/graph"
for query in ("include=", "include=taxonomy,", "include=taxonomy,taxonomy", "include=taxonomy&include=regions", "include=occurrences", "include=assessments", "include=taxonomy,%20regions", "include=%ZZ", "page=1", "limit=99999"):
    request(sample + "?" + query, status=400, code="invalid_parameter")
for sid in ("missing", "mdd:2.5:family:Felidae", "mdd:2.5:genus:Acinonyx"):
    request("/api/v1/species/" + quote(sid, safe="") + "/graph", status=404, code="not_found")
for sid in (" ", "a/b", "a" * 201):
    request("/api/v1/species/" + quote(sid, safe="") + "/graph", status=400, code="invalid_parameter")
for path in (sample, "/api/v1/stats"):
    request(path, method="HEAD")
    request(path, method="POST", status=405, code="method_not_allowed")
    request(path, {"unknown": "x"}, status=400, code="invalid_parameter")
request("/api/v1/stats?page=1", status=400, code="invalid_parameter")
request("/api/v1/stats?include=taxonomy", status=400, code="invalid_parameter")
request("/api/health")
request("/api/ready")
print(f"通过 {checks} 项公网检查：{len(species)} 个物种子图、{distribution_count} 条分布（{uncertain_count} 条 uncertain），统计与公开分类及地区接口一致。", flush=True)
