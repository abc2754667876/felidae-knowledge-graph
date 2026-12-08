"""Apply the reviewed zh-v4 name increment atomically to an existing v4 import.

Run on the database host with a payload assembled from the validated v5 formal
package. Credentials stay in the server-local auth file. Saves a before snapshot,
checks the imported baseline, and retains the old package and localization records.
"""
import argparse
import base64
import hashlib
import json
import re
import urllib.request
from datetime import datetime, timezone
from pathlib import Path


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('payload', type=Path)
    p.add_argument('--auth-file', type=Path, default=Path('/opt/neo4j/neo4j_auth.txt'))
    p.add_argument('--backup-dir', type=Path, default=Path('/opt/neo4j/backups/name-patches'))
    args = p.parse_args()
    raw = args.payload.read_bytes()
    payload = json.loads(raw)
    checksum = hashlib.sha256(raw).hexdigest()
    assert payload['speciesId'] == 'mdd:1005995'
    assert payload['nameZh'] == '北方潘帕斯猫'
    assert payload['release'] == 'preimport-5-zh-formal'
    user, password = args.auth_file.read_text().strip().split('/', 1)
    headers = {'Content-Type': 'application/json',
               'Authorization': 'Basic ' + base64.b64encode((user + ':' + password).encode()).decode()}
    base = 'http://127.0.0.1:7474/db/neo4j/tx'

    def request(url, data=None, method=None):
        body = json.dumps(data).encode() if data is not None else None
        req = urllib.request.Request(url, data=body, headers=headers, method=method)
        with urllib.request.urlopen(req, timeout=30) as response:
            result = json.load(response)
        if result.get('errors'):
            raise RuntimeError(json.dumps(result['errors']))
        return result

    tx = request(base, {'statements': []})
    commit = tx['commit']
    txurl = commit.rsplit('/', 1)[0]

    def query(statement, parameters=None):
        result = request(txurl, {'statements': [{'statement': statement, 'parameters': parameters or {}}]})
        return [dict(zip(result['results'][0]['columns'], x['row']))
                for x in result['results'][0]['data']]

    def verify():
        rows = query("MATCH (s:Species {id:$id})<-[:SUBJECT]-(st:Statement) "
                     "WHERE st.predicate='displayNameZh' AND st.isSelected=true AND st.reviewStatus='accepted' "
                     "MATCH (st)-[:SUPPORTED_BY]->(r:SourceRecord)-[:IN_RELEASE]->(d:DatasetRelease) "
                     "WHERE r.rightsStatus='approved' AND d.rightsStatus='approved' "
                     "RETURN s.nameZh AS nameZh,st.valueString AS value,d.id AS release,r.sourceUrl AS sourceUrl",
                     {'id': payload['speciesId']})
        assert len(rows) == 1 and rows[0]['nameZh'] == payload['nameZh']
        assert rows[0]['value'] == payload['nameZh'] and rows[0]['release'] == 'localization:zh-v4'
        coverage = query('MATCH (s:Species) RETURN count(s) AS total,count(s.nameZh) AS covered')[0]
        assert coverage == {'total': 46, 'covered': 46}
        return {'name': rows[0], 'coverage': coverage}

    try:
        prior = query('MATCH (n:ImportRun {id:$id}) RETURN n.checksum AS checksum', {'id': payload['patchId']})
        if prior:
            assert prior[0]['checksum'] == checksum, 'Immutable patch checksum differs'
            result = verify()
            request(txurl, method='DELETE')
            print(json.dumps({'alreadyApplied': True, **result}, ensure_ascii=False))
            return
        baseline = query('MATCH (n:ImportRun {id:$id}) RETURN n.checksum AS checksum,n.status AS status',
                         {'id': payload['baseImportId']})
        assert baseline == [{'checksum': payload['baseChecksum'], 'status': 'imported'}], 'Wrong baseline'
        before = query('MATCH (s:Species {id:$id}) RETURN properties(s) AS species', {'id': payload['speciesId']})
        assert len(before) == 1 and before[0]['species']['scientificName'] == 'Leopardus garleppi'
        assert 'nameZh' not in before[0]['species'], 'Unexpected existing Chinese name'
        assert query("MATCH (s:Species {id:$id})<-[:SUBJECT]-(st:Statement) "
                     "WHERE st.predicate='displayNameZh' RETURN st.id AS id", {'id': payload['speciesId']}) == []
        node_ids = [node['id'] for node in payload['nodes']]
        assert not query('MATCH (n:Entity) WHERE n.id IN $ids RETURN n.id AS id', {'ids': node_ids})
        assert query("MATCH (s:Source {id:'source:localization'}) RETURN count(s) AS n") == [{'n': 1}]
        args.backup_dir.mkdir(parents=True, exist_ok=True)
        backup = args.backup_dir / (payload['patchId'].replace(':', '_') + '.before.json')
        snapshot = {'capturedAt': datetime.now(timezone.utc).isoformat(), 'before': before,
                    'baseline': baseline, 'payload': payload, 'payloadSha256': checksum,
                    'createdNodeIds': node_ids + [payload['patchId']]}
        if backup.exists():
            assert json.loads(backup.read_text())['payloadSha256'] == checksum, 'Backup checksum differs'
        else:
            with backup.open('x') as out:
                json.dump(snapshot, out, ensure_ascii=False, indent=2)
        for node in payload['nodes']:
            assert all(re.fullmatch('[A-Za-z]+', label) for label in node['labels'])
            labels = ''.join(':' + label for label in node['labels'])
            dates = {k: v for k, v in node['properties'].items()
                     if k in ('createdAt', 'updatedAt', 'retrievedAt', 'startedAt')}
            props = {k: v for k, v in node['properties'].items() if k not in dates}
            temporal = ''.join(f',n.{key}=datetime(${key})' for key in dates)
            rows = query(f'CREATE (n{labels} {{id:$id}}) SET n += $props' + temporal + ' RETURN n.id AS id',
                         {'id': node['id'], 'props': props, **dates})
            assert rows == [{'id': node['id']}]
        marker = {'id': payload['patchId'], 'checksum': checksum, 'release': payload['release'],
                  'packageChecksum': payload['packageChecksum'], 'backup': str(backup)}
        query("CREATE (n:Entity:ImportRun {id:$id}) SET n.checksum=$checksum,n.pipelineVersion=$release,"
              "n.formalPackageChecksum=$packageChecksum,n.status='imported',n.scope='garleppi-name-editorial-increment',"
              "n.backupUri=$backup,n.createdAt=datetime(),n.updatedAt=datetime(),n.startedAt=datetime(),n.finishedAt=datetime()",
              marker)
        for edge in payload['edges']:
            assert re.fullmatch('[A-Z_]+', edge['type'])
            rows = query(f"MATCH (a:Entity {{id:$a}}),(b:Entity {{id:$b}}) "
                         f"CREATE (a)-[r:{edge['type']}]->(b) SET r += $props RETURN count(r) AS n",
                         {'a': edge['sourceId'], 'b': edge['targetId'], 'props': edge['properties']})
            assert rows == [{'n': 1}], 'Missing relationship endpoint'
        query('MATCH (s:Species {id:$id}) SET s.nameZh=$name RETURN s.id AS id',
              {'id': payload['speciesId'], 'name': payload['nameZh']})
        result = verify()
        request(commit, {'statements': []})
        print(json.dumps({'applied': True, 'backup': str(backup), 'patchChecksum': checksum, **result}, ensure_ascii=False))
    except BaseException:
        try:
            request(txurl, method='DELETE')
        except Exception:
            pass
        raise


if __name__ == '__main__':
    main()
