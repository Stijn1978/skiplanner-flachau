"""Bouwt een routeerbaar ski-netwerk (pistes + liften + horeca) voor Snow Space Salzburg / Flachau.

Input  (data/):  pistes.json (Overpass), lifts.json (Overpass), pois.json (Overpass), dem/*.png (terrarium z13)
Output (data/):  network.json
"""
import json, math, os, sys
from collections import defaultdict
from PIL import Image

DATA = os.path.join(os.path.dirname(__file__), '..', 'data')
# optioneel argument: submap met een ander skigebied, bv. `python3 tools/build_network.py obertauern`
D = os.path.join(DATA, sys.argv[1]) if len(sys.argv) > 1 else DATA
Z = 13
COSLAT = math.cos(math.radians(47.33))

# ---------- hoogte ----------
_tiles = {}
def ele(lat, lon):
    n = 2 ** Z
    fx = (lon + 180) / 360 * n
    fy = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    x, y = int(fx), int(fy)
    key = (x, y)
    if key not in _tiles:
        p = os.path.join(DATA, 'dem', f'{Z}_{x}_{y}.png')
        _tiles[key] = Image.open(p).convert('RGB').load() if os.path.exists(p) else None
    px = _tiles[key]
    if px is None:
        return None
    i, j = min(255, int((fx - x) * 256)), min(255, int((fy - y) * 256))
    r, g, b = px[i, j]
    return round(r * 256 + g + b / 256 - 32768)

def dist(a, b):
    return math.hypot((b[0] - a[0]) * 111320, (b[1] - a[1]) * 111320 * COSLAT)

def length(g):
    return sum(dist(a, b) for a, b in zip(g, g[1:]))

# ---------- inlezen ----------
pist = json.load(open(os.path.join(D, 'pistes.json')))['elements']
lifts_raw = json.load(open(os.path.join(D, 'lifts.json')))['elements']
pois_raw = json.load(open(os.path.join(D, 'pois.json')))['elements']

# namen/refs uit route-relaties doorgeven aan ways
relinfo = {}
for r in pist:
    if r['type'] != 'relation':
        continue
    t = r.get('tags', {})
    for m in r.get('members', []):
        if m['type'] == 'way':
            relinfo.setdefault(m['ref'], t)

PERSON_LIFTS = {'cable_car', 'gondola', 'mixed_lift', 'chair_lift', 'drag_lift', 't-bar',
                'j-bar', 'platter', 'rope_tow', 'magic_carpet', 'zip_line_no'}

# ---------- nodes ----------
nodes = {}       # key -> idx
node_list = []   # [lat, lon, ele]
def node(lat, lon):
    k = (round(lat, 6), round(lon, 6))
    if k not in nodes:
        nodes[k] = len(node_list)
        node_list.append([k[0], k[1], ele(lat, lon)])
    return nodes[k]

edges = []  # dict: kind, from, to, geom(idx list), len, drop, name, ref, diff, osm
pistes_out, lifts_out = [], []

for w in pist:
    if w['type'] != 'way':
        continue
    t = dict(relinfo.get(w['id'], {}))
    t.update(w.get('tags', {}))
    if t.get('area') == 'yes' or t.get('piste:type') != 'downhill':
        continue
    g = [(p['lat'], p['lon']) for p in w.get('geometry', []) if p]
    if len(g) < 2:
        continue
    diff = t.get('piste:difficulty', 'unknown')
    if diff in ('freeride', 'extreme'):
        kind = 'route'          # skiroute, niet geprepareerd
    else:
        kind = 'piste'
    name = t.get('piste:name') or t.get('name') or ''
    ref = t.get('piste:ref') or t.get('ref') or ''
    idx = [node(*p) for p in g]
    e0, e1 = node_list[idx[0]][2], node_list[idx[-1]][2]
    # richting: OSM-tekenrichting = bergaf; DEM als controle
    if e0 is not None and e1 is not None and e1 - e0 > 15:
        idx.reverse()
    L = length([node_list[i][:2] for i in idx])
    edges.append(dict(kind=kind, nodes=idx, len=round(L), name=name, ref=ref, diff=diff,
                      osm=w['id'], oneway=True))

for w in lifts_raw:
    t = w.get('tags', {})
    at = t.get('aerialway')
    if at not in PERSON_LIFTS:
        continue
    if t.get('disused') or t.get('abandoned') or t.get('construction') or 'proposed' in t:
        continue
    g = [(p['lat'], p['lon']) for p in w.get('geometry', []) if p]
    if len(g) < 2:
        continue
    idx = [node(*p) for p in g]
    e0, e1 = node_list[idx[0]][2], node_list[idx[-1]][2]
    if e0 is not None and e1 is not None and e0 > e1 + 10:
        idx.reverse()   # dal -> berg
    L = length([node_list[i][:2] for i in idx])
    dur = t.get('aerialway:duration')
    vert = (node_list[idx[-1]][2] or 0) - (node_list[idx[0]][2] or 0)
    # verbindingsbanen (G-Link, Panorama Link) rijden in beide richtingen
    both = at in ('cable_car', 'gondola') and (vert < 150 or 'link' in t.get('name', '').lower())
    edges.append(dict(kind='lift', liftType=at, nodes=idx, len=round(L), name=t.get('name', ''),
                      ref=t.get('ref', ''), osm=w['id'], oneway=not both, vert=vert,
                      capacity=t.get('aerialway:occupancy'), duration=dur))

# ---------- connectoren (snappen) ----------
# ruimtelijke index op alle nodes
grid = defaultdict(list)
CELL = 0.0005
for i, (la, lo, _) in enumerate(node_list):
    grid[(int(la / CELL), int(lo / CELL))].append(i)
def near(i, r):
    la, lo, _ = node_list[i]
    ci, cj = int(la / CELL), int(lo / CELL)
    k = int(r / 40) + 1
    for a in range(ci - k, ci + k + 1):
        for b in range(cj - k, cj + k + 1):
            for j in grid.get((a, b), ()):
                if j != i:
                    d = dist(node_list[i][:2], node_list[j][:2])
                    if d <= r:
                        yield j, d

node_edge = defaultdict(set)
for ei, e in enumerate(edges):
    for n in e['nodes']:
        node_edge[n].add(ei)

connectors = []
seen = set()
def add_conn(a, b, d):
    k = (min(a, b), max(a, b))
    if k in seen:
        return
    seen.add(k)
    connectors.append(dict(kind='walk', nodes=[a, b], len=round(d), oneway=False))

for ei, e in enumerate(edges):
    ends = [e['nodes'][0], e['nodes'][-1]]
    R = 80 if e['kind'] == 'lift' else 35
    for n in ends:
        best = {}
        for j, d in near(n, R):
            for ej in node_edge[j]:
                if ej == ei:
                    continue
                if ej not in best or d < best[ej][1]:
                    best[ej] = (j, d)
        for ej, (j, d) in best.items():
            add_conn(n, j, d)

edges.extend(connectors)

# ---------- splitsen tot graaf ----------
# elke edge wordt opgedeeld in segmenten tussen opeenvolgende "kruispunt"-nodes
deg = defaultdict(int)
for e in edges:
    for n in e['nodes']:
        deg[n] += 1
for e in edges:
    deg[e['nodes'][0]] += 2
    deg[e['nodes'][-1]] += 2

graph_edges = []
for ei, e in enumerate(edges):
    seg = [e['nodes'][0]]
    for n in e['nodes'][1:]:
        seg.append(n)
        if deg[n] > 1 or n == e['nodes'][-1]:
            L = length([node_list[i][:2] for i in seg])
            graph_edges.append(dict(src=ei, a=seg[0], b=seg[-1], len=round(L, 1),
                                    path=seg, oneway=e['oneway']))
            seg = [n]

# ---------- POI's ----------
pois = []
CAT = {'restaurant': 'restaurant', 'cafe': 'cafe', 'bar': 'bar', 'pub': 'bar', 'biergarten': 'bar',
       'nightclub': 'club', 'events_venue': 'bar', 'fast_food': 'restaurant'}
for e in pois_raw:
    t = e.get('tags', {})
    if not t.get('name'):
        continue
    if e['type'] == 'node':
        la, lo = e['lat'], e['lon']
    elif 'center' in e:
        la, lo = e['center']['lat'], e['center']['lon']
    elif 'bounds' in e:
        b = e['bounds']; la, lo = (b['minlat'] + b['maxlat']) / 2, (b['minlon'] + b['maxlon']) / 2
    elif 'geometry' in e:
        g = [p for p in e['geometry'] if p]; la = sum(p['lat'] for p in g) / len(g); lo = sum(p['lon'] for p in g) / len(g)
    else:
        continue
    cat = CAT.get(t.get('amenity'), 'hut' if t.get('tourism') == 'alpine_hut' else t.get('tourism', 'other'))
    # dichtste node van het netwerk (alleen pistes/liften)
    best, bd = None, 1e9
    ci, cj = int(la / CELL), int(lo / CELL)
    for a in range(ci - 4, ci + 5):
        for b in range(cj - 4, cj + 5):
            for j in grid.get((a, b), ()):
                d = dist((la, lo), node_list[j][:2])
                if d < bd:
                    best, bd = j, d
    pois.append(dict(name=t['name'], cat=cat, lat=round(la, 6), lon=round(lo, 6), ele=ele(la, lo),
                     node=best if bd <= 150 else None, distToPiste=round(bd) if best is not None else None,
                     web=t.get('website') or t.get('contact:website'), phone=t.get('phone') or t.get('contact:phone'),
                     hours=t.get('opening_hours'), osm=f"{e['type']}/{e['id']}"))

out = dict(nodes=node_list, edges=[{k: v for k, v in e.items()} for e in edges],
           graph=graph_edges, pois=pois,
           meta=dict(source='OpenStreetMap contributors (ODbL), OpenSkiMap, AWS Terrain Tiles',
                     base=dict(name='Hotel Waidmannsheil', addr='Wastlgasse 195, 5542 Flachau',
                               near='starjet 1 dalstation')))
json.dump(out, open(os.path.join(D, 'network.json'), 'w'), ensure_ascii=False)
print('nodes', len(node_list), 'edges', len(edges), 'graph', len(graph_edges), 'pois', len(pois),
      'connectors', len(connectors))
