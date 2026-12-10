#!/usr/bin/env python3
"""Read-only live contract checks for section 3.3, using Python stdlib only."""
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


allowed = {"scientificName", "nameEn", "displayNameZh", "alias", "isDomestic", "isExtinct",
           "authority", "authorityYear", "typeLocality", "taxonomyFlagged",
           "reportedConservationStatus", "CHILD_OF", "REPORTED_IN", "taxonomyNotes", "subspeciesRaw", "typeLocalityPoint"}
sources = listing("/api/v1/sources")
releases = listing("/api/v1/releases")
source_ids = {s["id"] for s in sources}
release_ids = {r["id"] for r in releases}
assert source_ids == {"source:mdd", "source:localization"}, sources
assert "mdd:2.5" in release_ids
assert all(r["sourceId"] in source_ids and r["license"] and r["retrievedAt"] for r in releases)
assert not any("iucn" in r.lower() or "gbif" in r.lower() for r in release_ids)
assert sources == sorted(sources, key=lambda s: (s["name"] is None, s["name"] or "", s["id"]))
assert releases == sorted(releases, key=lambda r: r["id"])
for path in ("/api/v1/sources", "/api/v1/releases"):
    full = sources if path.endswith("sources") else releases
    assert request(path, {"pageSize": 1})["items"] == full[:1]
    empty = request(path, {"page": 1000})
    assert empty["items"] == [] and empty["page"]["total"] == len(full)

species = listing("/api/v1/species", includeDomestic="true")
old_names = ne_count = evidence_count = 0
for sp in species:
    path = "/api/v1/species/" + quote(sp["id"], safe="")
    snapshot = request(path + "/reported-status")
    assert snapshot["speciesId"] == sp["id"]
    status = snapshot["reportedStatus"]
    assert status and status["code"] in {"EX", "EW", "CR", "EN", "VU", "NT", "LC", "DD", "NE"}
    assert status["rawValue"].split()[0] == status["code"]
    assert status["sourceVersion"] == "2.5" and status["sourceSnapshot"] == "IUCN 2025-2 via MDD"
    if "(as " in status["rawValue"]:
        assert status["asName"] == status["rawValue"].split("(as ", 1)[1].rstrip(")")
        assert status["taxonNameAtSource"] == status["asName"]
        old_names += 1
    else:
        assert status["asName"] is None
    ne_count += status["code"] == "NE"
    evidence = listing(path + "/evidence")
    assert evidence
    evidence_count += len(evidence)
    keys = [(e["statementId"], e["sourceRecordId"], e["releaseId"], e["sourceId"]) for e in evidence]
    assert keys == sorted(set(keys))
    for e in evidence:
        assert e["predicate"] in allowed
        assert e["sourceId"] in source_ids and e["releaseId"] in release_ids
        assert all(e[k] for k in ("statementId", "sourceRecordId", "releaseId", "sourceId"))
        assert not {"propertiesJson", "qualifiersJson", "rawUri", "locator", "recordKey", "coordinates"} & e.keys()
        assert e["rawValue"] is None or e["predicate"] == "reportedConservationStatus"
    status_evidence = listing(path + "/evidence", predicate="reportedConservationStatus")
    assert len(status_evidence) == len(status["evidence"])
    assert {e["statementId"] for e in status_evidence} == {e["statementId"] for e in status["evidence"]}
    assert all(e["reportedCode"] == status["code"] and e["rawValue"] == status["rawValue"] for e in status_evidence)
    # Target permissions and projection must agree with the existing public APIs.
    distribution_ids = {r["id"] for r in listing(path + "/regions")}
    assert {e["objectId"] for e in evidence if e["predicate"] == "REPORTED_IN"} == distribution_ids
    assert all(e["objectId"] is not None for e in evidence if e["predicate"] in {"CHILD_OF", "REPORTED_IN", "reportedConservationStatus"})
assert old_names > 0 and ne_count > 0
sample = "/api/v1/species/" + quote(species[0]["id"], safe="")
all_evidence = listing(sample + "/evidence")
assert request(sample + "/evidence", {"pageSize": 1})["items"] == all_evidence[:1]
assert request(sample + "/evidence", {"pageSize": 1, "page": 2})["items"] == all_evidence[1:2]
empty = request(sample + "/evidence", {"page": 1000})
assert empty["items"] == [] and empty["page"]["total"] == len(all_evidence)
for predicate in allowed:
    assert listing(sample + "/evidence", predicate=predicate) == [e for e in all_evidence if e["predicate"] == predicate]
for suffix in ("/reported-status", "/evidence"):
    for sid in ("missing", "mdd:2.5:genus:Acinonyx"):
        request("/api/v1/species/" + quote(sid, safe="") + suffix, status=404, code="not_found")
    for sid in (" ", "a/b", "a" * 201):
        request("/api/v1/species/" + quote(sid, safe="") + suffix, status=400, code="invalid_parameter")
for path in (sample + "/reported-status", sample + "/evidence", "/api/v1/sources", "/api/v1/releases"):
    request(path, method="POST", status=405, code="method_not_allowed")
    request(path, method="HEAD")
    request(path, {"unknown": "x"}, status=400, code="invalid_parameter")
for q in ({"predicate": "HAS_ASSESSMENT"}, {"predicate": "OCCUPIES"}, {"predicate": ""},
          {"predicate": "x' RETURN st"}, {"pageSize": 101}, {"page": 0}, {"pageSize": ""}):
    request(sample + "/evidence", q, status=400, code="invalid_parameter")
request(sample + "/evidence?page=1&page=2", status=400, code="invalid_parameter")
request(sample + "/reported-status", {"page": 1}, status=400, code="invalid_parameter")
print(f"通过 {checks} 项公网检查：{len(species)} 个物种，{evidence_count} 条公开证据，{old_names} 个旧学名限定，{ne_count} 个 NE；{len(sources)} 个来源、{len(releases)} 个发布。", flush=True)
