"""Berekent liftvolgorde hotel -> sector -> hotel (snelste, met tijdsmodel) en schrijft data/connections.json."""
import json, os, heapq
from collections import defaultdict
D = os.path.join(os.path.dirname(__file__), '..', 'data')
N = json.load(open(os.path.join(D, 'network.json'))); nodes, edges, graph = N['nodes'], N['edges'], N['graph']
# tijdsmodel (seconden): piste 8 m/s rood, 7 blauw, 6 zwart; lift ~5 m/s + 90 s wachten/instappen; wandelen 1 m/s
SPEED = {'easy': 7, 'novice': 6, 'intermediate': 8, 'advanced': 6, 'freeride': 5, 'unknown': 7}
LSPD = {'chair_lift': 5, 'gondola': 6, 'cable_car': 8, 't-bar': 3, 'platter': 3, 'drag_lift': 3, 'rope_tow': 2, 'magic_carpet': 1}
adj = defaultdict(list)
for g in graph:
    e = edges[g['src']]
    if e['kind'] == 'walk': t = g['len'] / 1.0
    elif e['kind'] == 'lift': t = g['len'] / LSPD.get(e['liftType'], 4) + (90 if g['a'] == e['nodes'][0] or g['b'] == e['nodes'][0] else 0)
    else: t = g['len'] / SPEED.get(e['diff'], 7)
    if e['kind'] == 'lift' and e['liftType'] in ('rope_tow', 'magic_carpet'): t += 600  # oefenliftjes vermijden
    adj[g['a']].append((g['b'], t, g['src']))
    if not g['oneway']: adj[g['b']].append((g['a'], t, g['src']))
def path(s, t):
    d = {s: 0}; prev = {}; pq = [(0, s)]
    while pq:
        c, u = heapq.heappop(pq)
        if u == t: break
        if c > d[u]: continue
        for v, w, ei in adj[u]:
            if c + w < d.get(v, 1e18): d[v] = c + w; prev[v] = (u, ei); heapq.heappush(pq, (c + w, v))
    seq = []; u = t
    while u != s: u, ei = prev[u]; seq.append(ei)
    seq.reverse()
    lifts, km = [], 0
    for ei in seq:
        e = edges[ei]
        if e['kind'] == 'lift' and (not lifts or lifts[-1] != e['name']): lifts.append(e['name'])
    km = sum(g['len'] for g in graph if False)
    return round(d[t] / 60), lifts
L = {e['name']: e for e in edges if e['kind'] == 'lift'}
start = L['starjet 1']['nodes'][0]
targets = {'Flachau – top Grießenkareck': ('Top Liner', True), 'Wagrain – dal Flying Mozart': ('Flying Mozart I', False),
           'Wagrain – Grafenberg (top)': ('Grafenbergbahn', True), 'Sonntagskogel': ('Sonntagskogelbahn II', False),
           'St. Johann – Alpendorf (dal)': ('Alpendorf Gondelbahn', False), 'Shuttleberg – Kleinarl kant': ('Bubble Shuttle', False),
           'Shuttleberg – Flachauwinkl dal': ('Sunshine Shuttle', False)}
res = []
for label, (lift, top) in targets.items():
    e = [x for x in edges if x['kind'] == 'lift' and x['name'] == lift]
    e = max(e, key=lambda x: x['len'])
    n = e['nodes'][-1] if top else e['nodes'][0]
    t1, l1 = path(start, n); t2, l2 = path(n, start)
    res.append(dict(target=label, heen_min=t1, heen=l1, terug_min=t2, terug=l2))
    print(label, t1, 'min:', ' → '.join(l1), '|| terug', t2, 'min:', ' → '.join(l2))
json.dump(res, open(os.path.join(D, 'connections.json'), 'w'), ensure_ascii=False, indent=1)
