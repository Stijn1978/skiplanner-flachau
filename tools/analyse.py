"""Controleert het netwerk: welke liften/pistes zijn bereikbaar vanaf starjet 1 (hotel) en terug."""
import json, os, heapq
from collections import defaultdict

D = os.path.join(os.path.dirname(__file__), '..', 'data')
N = json.load(open(os.path.join(D, 'network.json')))
nodes, edges, graph = N['nodes'], N['edges'], N['graph']

adj = defaultdict(list)
radj = defaultdict(list)
for g in graph:
    e = edges[g['src']]
    w = g['len'] * (3 if e['kind'] == 'walk' else 1)
    adj[g['a']].append((g['b'], w, g['src']))
    radj[g['b']].append((g['a'], w, g['src']))
    if not g['oneway']:
        adj[g['b']].append((g['a'], w, g['src']))
        radj[g['a']].append((g['b'], w, g['src']))

def reach(start, A):
    dist = {start: 0}; pq = [(0, start)]
    while pq:
        d, u = heapq.heappop(pq)
        if d > dist[u]:
            continue
        for v, w, _ in A[u]:
            if d + w < dist.get(v, 1e18):
                dist[v] = d + w; heapq.heappush(pq, (d + w, v))
    return dist

lifts = [(i, e) for i, e in enumerate(edges) if e['kind'] == 'lift']
sj1 = [i for i, e in lifts if e['name'].lower() == 'starjet 1'][0]
start = edges[sj1]['nodes'][0]
print('start node', start, nodes[start])
fw = reach(start, adj)
bw = reach(start, radj)
ok, oneway_only, unreach = [], [], []
for i, e in lifts:
    a = e['nodes'][0]
    vert = (nodes[e['nodes'][-1]][2] or 0) - (nodes[a][2] or 0)
    row = f"{e['name'] or '(naamloos ' + e['liftType'] + ')'} [{e['liftType']}] {e['len']}m +{vert}m"
    if a in fw and a in bw:
        ok.append(row)
    elif a in fw:
        oneway_only.append(row)
    else:
        unreach.append(row)
print('\nBEREIKBAAR + TERUG (%d):' % len(ok)); print('\n'.join(sorted(ok)))
print('\nALLEEN HEEN (%d):' % len(oneway_only)); print('\n'.join(sorted(oneway_only)))
print('\nNIET BEREIKBAAR (%d):' % len(unreach)); print('\n'.join(sorted(unreach)))

# km pistes in het bereikbare netwerk
km = defaultdict(float)
for e in edges:
    if e['kind'] in ('piste', 'route') and e['nodes'][0] in fw and e['nodes'][0] in bw:
        km[e['diff']] += e['len']
print('\nkm piste bereikbaar vanaf hotel:', {k: round(v / 1000, 1) for k, v in km.items()},
      'totaal', round(sum(km.values()) / 1000, 1))
up = [e for e in edges if e['kind'] == 'piste' and (nodes[e['nodes'][-1]][2] or 0) - (nodes[e['nodes'][0]][2] or 0) > 15]
print('pistes die (volgens DEM) bergop lopen:', len(up))
