"""Maakt data/area.json: sectoren, liften, pistes, horeca en verbindingen, voor de gids en de app."""
import json, os, heapq, math
from collections import defaultdict

D = os.path.join(os.path.dirname(__file__), '..', 'data')
N = json.load(open(os.path.join(D, 'network.json')))
nodes, edges, graph, pois = N['nodes'], N['edges'], N['graph'], N['pois']

SECTOR_LIFTS = {
    'Flachau': ['starjet 1', 'starjet 2', 'Starjet 3', 'spacejet 1', 'spacejet 2', 'Spacejet 3', 'achterjet',
                'Top Liner', 'Rote 8er I', 'Rote 8er II', 'Kogelalmbahn', 'Lacknerlift', 'Bergschlepplift',
                'Egglift', 'bingojet', 'dinojet', 'piggyjet', 'hofleitenjet', 'speedyjet', 'Rodelbahn Jet'],
    'Wagrain – Grießenkareck': ['Flying Mozart I', 'Flying Mozart II', 'Übungslift Flying Mozart',
                                 'Übungslift Edelweissalm', "WAGRAINi's Übungslift", "WAGRAINI's Zauberteppich",
                                 'Panorama Link'],
    'Wagrain – Grafenberg': ['G-Link Wagrain', 'Grafenbergbahn', 'Schlepplift Grafenberg', 'Hachau-Bahn',
                             'Stegbachlift', 'Übungslift Grafenberg'],
    'Sonntagskogel & Hirschkogel': ['Sonntagskogelbahn I', 'Sonntagskogelbahn II', 'Sonntagskogelbahn III',
                                     'Strassalmbahn', 'Hirschkogelbahn'],
    'St. Johann – Alpendorf': ['Alpendorf Gondelbahn', 'Gernkogelbahn', 'Buchaubahn', 'Obergassalmbahn',
                               'Tellerlift Obergassalm', 'Übungslift Obergassalm'],
    'Shuttleberg (Flachauwinkl – Kleinarl)': ['Absolut Shuttle', 'Bubble Shuttle', 'Champion Shuttle',
                                              'Family Shuttle', 'Lumberjack Shuttle', 'Powder Shuttle',
                                              'Sunshine Shuttle', 'Beginnerlift Flachauwinkl', 'Beginnerlift Kleinarl'],
}
lift_sector = {n.lower(): s for s, ls in SECTOR_LIFTS.items() for n in ls}

# --- bereikbaarheid vanaf hotel (starjet 1) heen én terug ---
adj, radj = defaultdict(list), defaultdict(list)
for g in graph:
    w = g['len'] * (3 if edges[g['src']]['kind'] == 'walk' else 1)
    adj[g['a']].append((g['b'], w)); radj[g['b']].append((g['a'], w))
    if not g['oneway']:
        adj[g['b']].append((g['a'], w)); radj[g['a']].append((g['b'], w))
def reach(s, A):
    d = {s: 0}; pq = [(0, s)]
    while pq:
        c, u = heapq.heappop(pq)
        if c > d[u]: continue
        for v, w in A[u]:
            if c + w < d.get(v, 1e18): d[v] = c + w; heapq.heappush(pq, (c + w, v))
    return d
start = next(e['nodes'][0] for e in edges if e['kind'] == 'lift' and e['name'].lower() == 'starjet 1')
fw, bw = reach(start, adj), reach(start, radj)
inside = lambda n: n in fw and n in bw

# --- sector per node: dichtstbijzijnde liftstation met bekende sector ---
stations = []
for e in edges:
    if e['kind'] == 'lift' and e['name'].lower() in lift_sector:
        s = lift_sector[e['name'].lower()]
        if e['name'] == 'Panorama Link':
            continue
        for n in (e['nodes'][0], e['nodes'][-1]):
            stations.append((nodes[n][0], nodes[n][1], s))
def sector_of(la, lo):
    best, bd = None, 1e18
    for a, b, s in stations:
        d = (a - la) ** 2 + ((b - lo) * 0.68) ** 2
        if d < bd: best, bd = s, d
    return best

def simplify(pts, tol=0.00006):
    if len(pts) < 3: return pts
    a, b = pts[0], pts[-1]
    dmax, idx = 0, 0
    for i in range(1, len(pts) - 1):
        p = pts[i]
        num = abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1]))
        den = math.hypot(b[0] - a[0], b[1] - a[1]) or 1e-12
        if num / den > dmax: dmax, idx = num / den, i
    if dmax > tol:
        return simplify(pts[:idx + 1], tol)[:-1] + simplify(pts[idx:], tol)
    return [a, b]

lifts, pistes = [], []
for i, e in enumerate(edges):
    if e['kind'] not in ('lift', 'piste', 'route') or not inside(e['nodes'][0]):
        continue
    pts = [[round(nodes[n][1], 5), round(nodes[n][0], 5)] for n in e['nodes']]
    e0, e1 = nodes[e['nodes'][0]][2] or 0, nodes[e['nodes'][-1]][2] or 0
    mid = nodes[e['nodes'][len(e['nodes']) // 2]]
    rec = dict(id=i, name=e.get('name') or '', ref=e.get('ref') or '', len=e['len'],
               top=max(e0, e1), bottom=min(e0, e1), g=simplify(pts))
    if e['kind'] == 'lift':
        rec.update(type=e['liftType'], sector=lift_sector.get(e['name'].lower()) or sector_of(mid[0], mid[1]),
                   both=not e['oneway'])
        lifts.append(rec)
    else:
        rec.update(diff=e['diff'], kind=e['kind'], sector=sector_of(mid[0], mid[1]))
        pistes.append(rec)

# pistes met dezelfde naam samenvoegen voor de lijst
runs = defaultdict(lambda: dict(len=0, top=0, bottom=9999, diffs=set(), sector=None, parts=0))
for p in pistes:
    key = (p['sector'], p['name'] or p['ref'] or '(zonder naam)', p['diff'])
    r = runs[key]; r['len'] += p['len']; r['top'] = max(r['top'], p['top']); r['bottom'] = min(r['bottom'], p['bottom'])
    r['parts'] += 1
run_list = [dict(sector=k[0], name=k[1], diff=k[2], len=v['len'], top=v['top'], bottom=v['bottom'])
            for k, v in runs.items()]

APRES = {'Zum Zottl', 'Kaminklause', 'Schonzeit & Wildzeit', 'Starchen Stadl', 'Ansitz/Ötzi-Schirmbar', 'Hofstadl', 'Dampfkessel', 'Wildzeit', 'Kuhstall', 'Almmonte Restaurant', 'Almstadl', 'Tenne, Apres ski & more',
         'Alpenhof Stadl', 'Eule Apreski', 'Musistadl', 'Gutshof - Musistadl', 'Bergwerk', 'Fliegenpilz', 'Ötzi bar',
         "Aster's Mountainclub", 'Butz & Stingl', 'Starchenstadl', 'Jagastüberl', 'Prechtlstadl', 'Gernkogelalm Salettl'}
ins_nodes = [n for n in range(len(nodes)) if inside(n)]
cell = defaultdict(list)
for n in ins_nodes:
    cell[(int(nodes[n][0] / 0.001), int(nodes[n][1] / 0.001))].append(n)
def nearest_inside(la, lo):
    best, bd = None, 1e18
    ci, cj = int(la / 0.001), int(lo / 0.001)
    for a in range(ci - 3, ci + 4):
        for b in range(cj - 3, cj + 4):
            for n in cell.get((a, b), ()):
                d = math.hypot((nodes[n][0] - la) * 111320, (nodes[n][1] - lo) * 75500)
                if d < bd: best, bd = n, d
    return best, bd
huts = []
for p in pois:
    p['node'], p['distToPiste'] = nearest_inside(p['lat'], p['lon'])
    if p['node'] is None or p['distToPiste'] > 250:
        continue
    if p['cat'] not in ('restaurant', 'bar', 'cafe', 'hut', 'club'):
        continue
    huts.append(dict(name=p['name'], cat=p['cat'], lat=p['lat'], lon=p['lon'], ele=p['ele'], node=p['node'],
                     dist=p['distToPiste'], sector=sector_of(p['lat'], p['lon']),
                     apres=p['name'] in APRES, valley=(p['ele'] or 0) < 1000, web=p['web'], hours=p['hours']))
# dubbels (zelfde naam binnen 60 m) eruit
seen, uniq = [], []
for h in sorted(huts, key=lambda h: h['dist']):
    if any(h['name'].split()[0].lower() == s['name'].split()[0].lower() and abs(h['lat'] - s['lat']) < 0.0006 and abs(h['lon'] - s['lon']) < 0.0008 for s in seen):
        continue
    seen.append(h); uniq.append(h)
huts = sorted(uniq, key=lambda h: (h['sector'], -(h['ele'] or 0)))

# --- snelste weg van hotel naar elke sector (aantal liften) ---
out = dict(base=dict(name='Hotel Waidmannsheil', addr='Wastlgasse 195, 5542 Flachau', lat=nodes[start][0],
                     lon=nodes[start][1], ele=nodes[start][2], lift='starjet 1'),
           sectors=list(SECTOR_LIFTS), lifts=lifts, pistes=pistes, runs=run_list, huts=huts,
           stats=dict(pisteKm={d: round(sum(p['len'] for p in pistes if p['diff'] == d) / 1000, 1)
                               for d in sorted({p['diff'] for p in pistes})},
                      lifts=len(lifts), huts=len(huts),
                      top=max(l['top'] for l in lifts), bottom=min(l['bottom'] for l in lifts)),
           source='© OpenStreetMap-bijdragers (ODbL) · OpenSkiMap · AWS Terrain Tiles')
json.dump(out, open(os.path.join(D, 'area.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
print(json.dumps(out['stats'], ensure_ascii=False))
from collections import Counter
print(Counter(h['sector'] for h in huts)); print(Counter(l['sector'] for l in lifts))
print(os.path.getsize(os.path.join(D, 'area.json')))

# ---------- officiële huttengids samenvoegen ----------
import unicodedata, re
def norm(s):
    s = unicodedata.normalize('NFKD', s.lower()).encode('ascii', 'ignore').decode()
    s = s.replace('ss', 's').replace('hutte', 'hutte')
    return re.sub(r'[^a-z]', '', s)
ALIAS = {'Ansitz/Ötzi-Schirmbar': 'Ansitz', 'Buchau Salettl': 'Buchau Saletti', 'Buchau-Hütte': 'Buchauhütte',
         'Edelweissalm': 'Edelweißalm', 'Gasthof Höllenstein': 'Berggasthof Höllenstein', 'Großunterbergalm': 'Großunterberg Alm',
         'Kogelalm': 'Koglalm', 'Kreisten Alm': 'Kreistenalm', 'Kühbergalm': 'Kühberg Alm', 'Lisa Alm': 'Lisa-Alm',
         'Munzenhof': 'Munzenalm', 'Oberforsthof Alm': 'Oberforsthofalm', 'Purzelbaumalm': 'Purzelbaum Alm',
         'Schonzeit & Wildzeit': 'Schonzeit', 'Starchen Stadl': 'Starchenstadl', 'Strassalm': 'Straßalm',
         'Zum Holzwurm': 'Holzwurm', 'Zur Brennhütte': "Brennhütt'n", 'Grießenkarhaus': 'Griessenkarhaus',
         'Almstadl': 'Almstadl', 'Sonnalm': 'Sonnalm', 'SternAlm': 'Alpengasthof Sternhof'}
# posities voor hutten die niet in OSM staan, afgeleid van de liftstation-omschrijving in de gids (benadering)
def lift_end(name, top):
    e = next(e for e in edges if e['kind'] == 'lift' and e['name'].lower() == name.lower())
    n = e['nodes'][-1] if top else e['nodes'][0]
    return nodes[n][0], nodes[n][1]
APPROX = {'Kaminklause': lift_end('achterjet', False), 'Zum Zottl': lift_end('starjet 1', False),
          'Herzerlalm': (47.3530, 13.3850), 'Waldschenke': (47.3515, 13.3790),
          'Gut Berg Stadl': (47.3215, 13.2060)}
official = json.load(open(os.path.join(D, 'official_huts.json')))
allpois = {norm(p['name']): p for p in pois}
byname = {norm(h['name']): h for h in huts}
merged = []
for o in official:
    key = norm(ALIAS.get(o['name'], o['name']))
    h = byname.get(key)
    if h is None:
        p = allpois.get(key)
        if p:
            n, d = nearest_inside(p['lat'], p['lon'])
            h = dict(name=p['name'], cat=p['cat'], lat=p['lat'], lon=p['lon'], ele=p['ele'], node=n, dist=round(d),
                     sector=sector_of(p['lat'], p['lon']), apres=False, valley=(p['ele'] or 0) < 1000, web=p['web'], hours=p['hours'])
        elif o['name'] in APPROX:
            la, lo = APPROX[o['name']]; n, d = nearest_inside(la, lo)
            h = dict(name=o['name'], cat='restaurant', lat=la, lon=lo, ele=nodes[n][2], node=n, dist=round(d),
                     sector=sector_of(la, lo), apres=False, valley=nodes[n][2] < 1000, web=None, hours=None, approx=True)
        else:
            print('NIET GEVONDEN:', o['name']); continue
    h = dict(h); h.update(name=o['name'], official=True, addr=o['addr'], phone=o['phone'], desc=o['desc'])
    h['apres'] = h['apres'] or o['name'] in APRES or norm(o['name']) in {norm(x) for x in APRES}
    merged.append(h)
used = {norm(ALIAS.get(o['name'], o['name'])) for o in official} | {norm('Ötzi bar'), norm('Wildzeit'), norm('Kühbergalm')}
for h in huts:
    if norm(h['name']) not in used:
        h = dict(h); h['official'] = False; merged.append(h)
for h in merged:
    h['dist'] = round(h['dist'])
    for k in ('lat', 'lon'): h[k] = round(h[k], 5)
out['huts'] = sorted(merged, key=lambda h: (h['sector'], -(h['ele'] or 0)))
out['stats']['huts'] = len(merged)
json.dump(out, open(os.path.join(D, 'area.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
print('hutten totaal', len(merged), 'officieel', sum(h['official'] for h in merged))
