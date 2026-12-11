#!/usr/bin/env python3
"""Rebuild the small, public country-boundary asset used by the distribution globe."""
import json
import pathlib
import sys
import urllib.request

SOURCE = 'https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@v5.1.2/geojson/ne_50m_admin_0_countries.geojson'
ROOT = pathlib.Path(__file__).resolve().parents[1]
raw = pathlib.Path(sys.argv[1]).read_bytes() if len(sys.argv) > 1 else urllib.request.urlopen(SOURCE, timeout=30).read()
features = []


def rounded(value):
    return [rounded(item) for item in value] if isinstance(value, list) else round(value, 3)


def simplify_ring(points, tolerance=0.035):
    """Douglas–Peucker, retaining every island and at least a valid closed ring."""
    keep = {0, len(points) - 1}
    stack = [(0, len(points) - 1)]
    while stack:
        start, end = stack.pop()
        ax, ay = points[start]
        bx, by = points[end]
        dx, dy = bx - ax, by - ay
        length = dx * dx + dy * dy
        farthest, distance = start, tolerance * tolerance
        for index in range(start + 1, end):
            x, y = points[index]
            t = max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / length)) if length else 0
            squared = (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2
            if squared > distance:
                farthest, distance = index, squared
        if farthest != start:
            keep.add(farthest)
            stack.extend([(start, farthest), (farthest, end)])
    result = [points[index] for index in sorted(keep)]
    return rounded(result if len(result) >= 4 else points)


def simplify_geometry(geometry):
    coordinates = geometry['coordinates']
    return {'type': geometry['type'], 'coordinates': [simplify_ring(ring) for ring in coordinates]
            if geometry['type'] == 'Polygon' else [[simplify_ring(ring) for ring in polygon] for polygon in coordinates]}


for feature in json.loads(raw)['features']:
    p = feature['properties']
    geometry = feature['geometry']
    code = p['ISO_A2_EH']
    # Keep Natural Earth's geometry, while associating its Somaliland unit with SO.
    if p['ADM0_A3'] == 'SOL':
        code = 'SO'
    if code == '-99':
        continue
    if code == 'FR':
        # MDD lists French Guiana separately. Extract its existing polygons rather
        # than colouring the whole French country feature for a GF record.
        guiana, remainder = [], []
        for polygon in geometry['coordinates']:
            ring = polygon[0]
            target = guiana if all(-55 < point[0] < -50 and 1 < point[1] < 7 for point in ring) else remainder
            target.append(polygon)
        assert guiana, 'French Guiana polygons missing from source'
        features.append({'type': 'Feature', 'properties': {'code': 'GF', 'name': 'French Guiana', 'lat': 4, 'lng': -53}, 'geometry': simplify_geometry({'type': 'MultiPolygon', 'coordinates': guiana})})
        geometry = {'type': 'MultiPolygon', 'coordinates': remainder}
    features.append({'type': 'Feature', 'properties': {'code': code, 'name': p['ADMIN'], 'lat': p['LABEL_Y'], 'lng': p['LABEL_X']}, 'geometry': simplify_geometry(geometry)})

needed = set(json.loads((ROOT.parent / 'data-pipeline/config/mdd-region-codes.json').read_text())['mapping'].values())
assert not needed - {feature['properties']['code'] for feature in features}, 'Missing MDD region boundaries'
output = ROOT / 'public/globe/countries.geojson'
output.parent.mkdir(parents=True, exist_ok=True)
output.write_text(json.dumps({'type': 'FeatureCollection', 'features': features}, ensure_ascii=False, separators=(',', ':')) + '\n')
print(f'{len(features)} features; all {len(needed)} MDD region codes covered; {output.stat().st_size:,} bytes')
