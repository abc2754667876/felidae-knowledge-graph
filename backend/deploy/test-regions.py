#!/usr/bin/env python3
"""Read-only HTTP smoke tests for the deployed region/distribution APIs."""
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
        body = json.load(response)
        assert response.status == status, (path, response.status, body)
        assert "application/json" in response.headers["Content-Type"], path
        if code:
            assert body["error"]["code"] == code, (path, body)
        if status == 405:
            assert response.headers["Allow"] == "GET, HEAD"
    checks += 1
    return body.get("data", body)


def rid(value):
    return quote(value, safe="")


regions = request("/api/v1/regions", {"pageSize": 100})
second = request("/api/v1/regions", {"pageSize": 100, "page": 2})
all_regions = regions["items"] + second["items"]
assert len({r["id"] for r in all_regions}) == regions["page"]["total"]
for kind in ("country", "continent"):
    result = request("/api/v1/regions", {"kind": kind, "pageSize": 100})
    assert all(r["kind"] == kind for r in result["items"])
    assert result["page"]["total"] == sum(r["kind"] == kind for r in all_regions)
china = request("/api/v1/regions/iso3166%3ACN")
assert china["displayName"] == "中国" and china["iso2"] == "CN"
for q in ("中国", "CHINA", "cn"):
    result = request("/api/v1/regions", {"q": q, "pageSize": 100})
    assert "iso3166:CN" in {r["id"] for r in result["items"]}
empty = request("/api/v1/regions", {"page": 1000})
assert empty["items"] == [] and empty["page"]["total"] == len(all_regions)
assert request("/api/v1/regions", {"q": "no-such-region-987654"})["items"] == []

for region_id in ("iso3166:CN", "iso3166:TG", "continent:Africa"):
    partitions = {}
    for presence in ("reported", "uncertain", "all"):
        params = {"presence": presence, "pageSize": 100}
        result = request("/api/v1/regions/" + rid(region_id) + "/species", params)
        expected = request("/api/v1/species", dict(params, regionId=region_id))
        assert result == expected
        assert all(s["isDomestic"] is False for s in result["items"])
        partitions[presence] = {s["id"] for s in result["items"]}
    assert partitions["all"] == partitions["reported"] | partitions["uncertain"]

species = request("/api/v1/species", {"includeDomestic": "true", "pageSize": 100})
edge_count = uncertain_count = domestic_count = 0
for sp in species["items"]:
    distributions = request("/api/v1/species/" + rid(sp["id"]) + "/regions", {"pageSize": 100})
    assert len(distributions["items"]) == distributions["page"]["total"]
    if sp["isDomestic"]:
        domestic_count += 1
        assert distributions["items"] == []
    for d in distributions["items"]:
        assert d["id"] in {r["id"] for r in all_regions}
        assert d["presenceQualifier"] in ("reported", "uncertain") and d["evidence"]
        assert set(d) == {"id", "kind", "nameZh", "nameEn", "displayName", "iso2", "codeSystem", "presenceQualifier", "evidence"}
        for e in d["evidence"]:
            assert all(e[k] for k in ("statementId", "sourceRecordId", "releaseId", "sourceId"))
            assert set(e) == {"statementId", "sourceRecordId", "releaseId", "sourceId", "sourceName", "sourceUrl", "citation", "license"}
        edge_count += 1
        uncertain_count += d["presenceQualifier"] == "uncertain"
assert edge_count and uncertain_count and domestic_count

path = "/api/v1/species/mdd%3A1005979/regions"
first = request(path, {"pageSize": 1})
second = request(path, {"pageSize": 1, "page": 2})
assert first["page"]["total"] == second["page"]["total"] and first["items"] != second["items"]
empty = request(path, {"page": 1000})
assert empty["items"] == [] and empty["page"]["total"] == first["page"]["total"]
for path in ("/api/v1/regions/missing", "/api/v1/regions/missing/species", "/api/v1/species/missing/regions", "/api/v1/species/mdd%3A2.5%3Agenus%3AAcinonyx/regions"):
    request(path, status=404, code="not_found")
for path, params in (
    ("/api/v1/regions", {"kind": "planet"}),
    ("/api/v1/regions", {"pageSize": 101}),
    ("/api/v1/regions", [("page", 1), ("page", 2)]),
    ("/api/v1/regions/iso3166%3ACN", {"q": "China"}),
    ("/api/v1/regions/iso3166%3ACN/species", {"presence": "maybe"}),
    ("/api/v1/regions/iso3166%3ACN/species", {"includeDomestic": "1"}),
    ("/api/v1/species/mdd%3A1005979/regions", {"presence": "reported"}),
):
    request(path, params, status=400, code="invalid_parameter")
for path in ("/api/v1/regions", "/api/v1/regions/iso3166%3ACN", "/api/v1/regions/iso3166%3ACN/species", "/api/v1/species/mdd%3A1005979/regions"):
    request(path, method="POST", status=405, code="method_not_allowed")
request("/api/health")
request("/api/ready")
print(f"通过 {checks} 次公网 HTTP 检查：{len(all_regions)} 个地区，{len(species['items'])} 个物种，{edge_count} 条报告分布（{uncertain_count} 条 uncertain）。")
