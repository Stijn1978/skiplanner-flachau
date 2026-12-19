"""Exporteert een compact, routeerbaar netwerk voor de app: app/data/net.json.

Alleen het deel dat vanaf starjet 1 heen én terug bereikbaar is.
edges: k = p (piste) | r (skiroute) | l (lift) | w (wandelen/verbinding)
segs : routeerbare stukken [a, b, edgeIndex, lengte_m, beide_richtingen(0/1)]
"""
import json, os, heapq
from collections import defaultdict

ROOT = os.path.join(os.path.dirname(__file__), '..')
D = os.path.join(ROOT, 'data')
N = json.load(open(os.path.join(D, 'network.json')))
A = json.load(open(os.path.join(D, 'area.json')))
nodes, edges, graph = N['nodes'], N['edges'], N['graph']

adj, radj = defaultdict(list), defaultdict(list)
for g in graph:
    adj[g['a']].append(g['b']); radj[g['b']].append(g['a'])
    if not g['oneway']:
        adj[g['b']].append(g['a']); radj[g['a']].append(g['b'])
def reach(s, A_):
    seen = {s}; st = [s]
    while st:
        u = st.pop()
        for v in A_[u]:
            if v not in seen: seen.add(v); st.append(v)
    return seen
start = next(e['nodes'][0] for e in edges if e['kind'] == 'lift' and e['name'].lower() == 'starjet 1')
ok = reach(start, adj) & reach(start, radj)

# hernummeren
used = set()
for g in graph:
    if g['a'] in ok and g['b'] in ok:
        used.update(g['path'])
remap = {}
out_nodes = []
for n in sorted(used):
    remap[n] = len(out_nodes)
    la, lo, el = nodes[n]
    out_nodes.append([round(la, 6), round(lo, 6), el if el is not None else 0])

KIND = {'piste': 'p', 'route': 'r', 'lift': 'l', 'walk': 'w'}
eidx = {}
out_edges = []
segs = []
for g in graph:
    if g['a'] not in ok or g['b'] not in ok:
        continue
    src = g['src']
    if src not in eidx:
        e = edges[src]
        eidx[src] = len(out_edges)
        rec = dict(k=KIND[e['kind']], n=e.get('name') or e.get('ref') or '', len=e['len'])
        if e['kind'] in ('piste', 'route'):
            rec['d'] = e['diff']
            if e.get('ref'): rec['r'] = e['ref']
            rec['o'] = e['osm']      # vaste sleutel (OSM-way) voor gedane pistes, ook na een nieuwe export
        if e['kind'] == 'lift':
            rec['t'] = e['liftType']
            rec['up'] = (nodes[e['nodes'][-1]][2] or 0) - (nodes[e['nodes'][0]][2] or 0)
        out_edges.append(rec)
    segs.append([remap[g['a']], remap[g['b']], eidx[src], round(g['len']), 0 if g['oneway'] else 1,
                 [remap[n] for n in g['path']]])

# sector per edge (uit area.json) voor weergave
sec_by_id = {p['id']: p['sector'] for p in A['pistes']}
sec_by_id.update({l['id']: l['sector'] for l in A['lifts']})
for src, i in eidx.items():
    if src in sec_by_id:
        out_edges[i]['s'] = A['sectors'].index(sec_by_id[src])

huts = []
for h in A['huts']:
    if h['node'] in remap:
        huts.append(dict(n=h['name'], node=remap[h['node']], ele=h['ele'], lat=h['lat'], lon=h['lon'],
                         s=A['sectors'].index(h['sector']), c=h['cat'], apres=h['apres'], off=h.get('official', False),
                         desc=(h.get('desc') or '')[:200], addr=h.get('addr') or ''))

out = dict(v=1, nodes=out_nodes, edges=out_edges, segs=segs, huts=huts, sectors=A['sectors'],
           base=dict(name='Hotel Waidmannsheil', node=remap[start], lat=nodes[start][0], lon=nodes[start][1]),
           lifts_open='08:30', lifts_close='16:30',
           source=A['source'])
os.makedirs(os.path.join(ROOT, 'app', 'data'), exist_ok=True)
p = os.path.join(ROOT, 'app', 'data', 'net.json')
json.dump(out, open(p, 'w'), ensure_ascii=False, separators=(',', ':'))
print('nodes', len(out_nodes), 'edges', len(out_edges), 'segs', len(segs), 'huts', len(huts), 'bytes', os.path.getsize(p))
