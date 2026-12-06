"""Offline preflight by default. --execute explicitly enables writes to Neo4j.

Requires neo4j Python driver only for execution. No APOC and no admin import.
Run once, serially, against a dedicated database; changing a release requires a
new immutable package ID, rather than applying a different snapshot over it.
"""
import argparse
import json
import os
import re
from datetime import date, datetime
from pathlib import Path
from build_package import BASE, rows, sha
from validate_package import validate


def converted(props, manifest):
    for key, typ in manifest['temporalTypes'].items():
        if key in props:
            props[key] = datetime.fromisoformat(props[key]) if typ == 'datetime' else date.fromisoformat(props[key])
    if any(key in props for key in manifest['pointTypes']):
        from neo4j.spatial import WGS84Point
        for key in manifest['pointTypes']:
            if key in props:
                props[key] = WGS84Point(props[key])
    return props


def chunks(iterator, size=500):
    batch = []
    for item in iterator:
        batch.append(item)
        if len(batch) == size:
            yield batch; batch = []
    if batch:
        yield batch


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('package', nargs='?', type=Path, default=BASE / 'formal')
    parser.add_argument('--execute', action='store_true')
    args = parser.parse_args(); package = args.package.resolve()
    result = validate(package)
    if not args.execute:
        print(json.dumps(dict(passed=result['passed'], databaseImportExecuted=False), indent=2)); return
    from neo4j import GraphDatabase
    manifests = []
    def collect(p):
        if any(p == entry[0] for entry in manifests):
            return
        manifest = json.loads((p / 'manifest.json').read_text())
        for dep in manifest['dependencies']:
            collect((p / dep).resolve())
        manifests.append((p, manifest))
    collect(package)
    # Environment values are never logged or placed in manifests.
    with GraphDatabase.driver(os.environ['NEO4J_URI'], auth=(os.environ['NEO4J_USERNAME'], os.environ['NEO4J_PASSWORD'])) as driver:
        driver.verify_connectivity()
        database = os.environ.get('NEO4J_DATABASE', 'neo4j')
        with driver.session(database=database) as session:
            session.run('CREATE CONSTRAINT entity_id_unique IF NOT EXISTS FOR (n:Entity) REQUIRE n.id IS UNIQUE').consume()
            for folder, manifest in manifests:
                fingerprint = sha(folder / 'manifest.json')
                marker = 'package:' + manifest['package'] + ':' + manifest['release']
                existing = session.run('MATCH (n:Entity {id:$id}) RETURN n.checksum AS checksum', id=marker).single()
                if existing and existing['checksum'] != fingerprint:
                    raise ValueError('Immutable package checksum differs; use a new version/database')
                # Persist marker before batches so a failed partial run cannot be replaced by another snapshot.
                session.run('MERGE (n:Entity:ImportRun {id:$id}) ON CREATE SET n.createdAt=datetime(),n.startedAt=datetime(),n.pipelineVersion=$pipeline SET n.checksum=$checksum,n.status="importing",n.updatedAt=datetime()', id=marker, checksum=fingerprint, pipeline=manifest["release"]).consume()
                for file in sorted((folder / 'nodes').glob('*.csv')):
                    if not re.fullmatch('[A-Za-z]+', file.stem):
                        raise ValueError('Invalid label')
                    for batch in chunks(rows(file)):
                        labels = batch[0]['labels'].split(';')
                        if any(not re.fullmatch('[A-Za-z]+', x) for x in labels) or any(r['labels'] != batch[0]['labels'] for r in batch):
                            raise ValueError('Invalid labels')
                        data = []
                        for r in batch:
                            p = converted(json.loads(r['propertiesJson']), manifest)
                            created = p.pop('createdAt')
                            data.append(dict(id=r['id'], created=created, props=p))
                        query = 'UNWIND $rows AS row MERGE (n:Entity {id:row.id}) ON CREATE SET n.createdAt=row.created SET n' + ''.join(':' + x for x in labels if x != 'Entity') + ' SET n += row.props RETURN count(n) AS total'
                        n = session.execute_write(lambda tx: tx.run(query, rows=data).single()['total'])
                        if n != len(data):
                            raise ValueError('Node batch lost rows')
                for file in sorted((folder / 'relationships').glob('*.csv')):
                    for batch in chunks(rows(file)):
                        data = [dict(source=r['sourceId'], target=r['targetId'], key=r['factKey'], props=json.loads(r['propertiesJson'])) for r in batch]
                        query = f'UNWIND $rows AS row MATCH (a:Entity {{id:row.source}}), (b:Entity {{id:row.target}}) MERGE (a)-[r:{file.stem} {{factKey:row.key}}]->(b) SET r += row.props RETURN count(r) AS total'
                        def write(tx):
                            n = tx.run(query, rows=data).single()['total']
                            if n != len(data):
                                raise ValueError('Relationship endpoint missing; batch rolled back')
                            return n
                        session.execute_write(write)
                session.run('MATCH (n:Entity {id:$id}) SET n.status="imported", n.finishedAt=datetime()', id=marker).consume()
            for file in [Path(__file__).with_name('schema.cypher')]:
                for query in file.read_text().split(';'):
                    if query.strip():
                        session.run(query).consume()
    print('Import completed; run acceptance.cypher against the same database.')


if __name__ == '__main__':
    main()
