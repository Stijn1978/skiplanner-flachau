"""Exporteert een uitstapgebied als apart routeerbaar netwerk voor de app.

Gebruik: python3 tools/export_excursion.py <id>
Instellingen per gebied staan in AREAS hieronder.
"""
import json, os, sys, math
from collections import defaultdict

ROOT = os.path.join(os.path.dirname(__file__), '..')
AREAS = {
    'zauchensee': dict(
        net='data/network.json', name='Zauchensee – Flachauwinkl', start_lift='Highliner I',
        start_name='Dalstation Highliner I (Flachauwinkl)',
        travel='Met de auto ±15 min vanaf Flachau (A10, afrit Flachau → Flachauwinkl); parking aan de Highliner I. Zelfde Ski amadé-pas.',
        close='16:15'),
    'obertauern': dict(
        net='data/obertauern/network.json', name='Obertauern', start_lift=None, center=(47.2505, 13.5590),
        start_name='Obertauern centrum',
        travel='Met de auto ±45 min vanaf Flachau (via Radstadt, B99 over de Tauernpas). Rondje rond de pas kan in beide richtingen. Zelfde Ski amadé-pas.',
        close='16:15'),
}

def main(aid):
    cfg = AREAS[aid]
    N = json.load(open(os.path.join(ROOT, cfg['net'])))
    nodes, edges, graph, pois = N['nodes'], N['edges'], N['graph'], N['pois']
    adj, radj = defaultdict(list), defaultdict(list)
    for g in graph:
        adj[g['a']].append(g['b']); radj[g['b']].append(g['a'])
        if not g['oneway']:
            adj[g['b']].append(g['a']); radj[g['a']].append(g['b'])
    def reach(s, A):
        seen = {s}; st = [s]
        while st:
            u = st.pop()
            for v in A[u]:
                if v not in seen: seen.add(v); st.append(v)
        return seen
    lifts = [e for e in edges if e['kind'] == 'lift']
    if cfg['start_lift']:
        start = next(e for e in lifts if e['name'] == cfg['start_lift'])['nodes'][0]
    else:  # liftdalstation dichtst bij het centrum met het grootste bereikbare netwerk
        la0, lo0 = cfg['center']
        cands = sorted(lifts, key=lambda e: (nodes[e['nodes'][0]][0] - la0) ** 2 + ((nodes[e['nodes'][0]][1] - lo0) * .68) ** 2)[:6]
        best = None
        for e in cands:
            s = e['nodes'][0]; ok = reach(s, adj) & reach(s, radj)
            km = sum(x['len'] for x in edges if x['kind'] == 'piste' and x['nodes'][0] in ok)
            if best is None or km > best[0] + 2000: best = (km, s, e['name'])
        start = best[1]; cfg['start_name'] = f"{cfg['start_name']} (dalstation {best[2]})"
    ok = reach(start, adj) & reach(start, radj)

    used = set()
    for g in graph:
        if g['a'] in ok and g['b'] in ok: used.update(g['path'])
    remap, out_nodes = {}, []
    for n in sorted(used):
        remap[n] = len(out_nodes); la, lo, el = nodes[n]; out_nodes.append([round(la, 6), round(lo, 6), el or 0])
    KIND = {'piste': 'p', 'route': 'r', 'lift': 'l', 'walk': 'w'}
    eidx, out_edges, segs = {}, [], []
    for g in graph:
        if g['a'] not in ok or g['b'] not in ok: continue
        src = g['src']
        if src not in eidx:
            e = edges[src]; eidx[src] = len(out_edges)
            rec = dict(k=KIND[e['kind']], n=e.get('name') or e.get('ref') or '', len=e['len'], s=0)
            if e['kind'] in ('piste', 'route'): rec['d'] = e['diff'] if e['diff'] in ('easy', 'intermediate', 'advanced', 'novice', 'freeride') else ('advanced' if e['diff'] == 'expert' else 'intermediate')
            if e['kind'] in ('piste', 'route') and e.get('ref'): rec['r'] = e['ref']
            if e['kind'] in ('piste', 'route'): rec['o'] = e['osm']   # vaste sleutel voor gedane pistes
            if e['kind'] == 'lift':
                rec['t'] = e['liftType']; rec['up'] = (nodes[e['nodes'][-1]][2] or 0) - (nodes[e['nodes'][0]][2] or 0)
            out_edges.append(rec)
        segs.append([remap[g['a']], remap[g['b']], eidx[src], round(g['len']), 0 if g['oneway'] else 1, [remap[n] for n in g['path']]])

    # horeca binnen 150 m van het bereikbare netwerk
    grid = defaultdict(list)
    for n in used: grid[(int(nodes[n][0] / .001), int(nodes[n][1] / .001))].append(n)
    huts, seen = [], set()
    for p in pois:
        if p['cat'] not in ('restaurant', 'bar', 'cafe', 'hut', 'club') or p['name'] in seen: continue
        best, bd = None, 1e9
        ci, cj = int(p['lat'] / .001), int(p['lon'] / .001)
        for a in range(ci - 2, ci + 3):
            for b in range(cj - 2, cj + 3):
                for n in grid.get((a, b), ()):
                    d = math.hypot((nodes[n][0] - p['lat']) * 111320, (nodes[n][1] - p['lon']) * 75500)
                    if d < bd: best, bd = n, d
        if best is None or bd > 150: continue
        seen.add(p['name'])
        apres = p['cat'] in ('bar', 'club') or any(w in p['name'].lower() for w in ('schirm', 'bar', 'stadl', 'après', 'apres'))
        huts.append(dict(n=p['name'], node=remap[best], ele=p['ele'], lat=p['lat'], lon=p['lon'], s=0, c=p['cat'], apres=apres, off=True,
                         desc='', addr=''))
    km = sum(e['len'] for e in out_edges if e['k'] in ('p', 'r')) / 1000
    out = dict(v=1, id=aid, name=cfg['name'], nodes=out_nodes, edges=out_edges, segs=segs, huts=huts, sectors=[cfg['name']],
               base=dict(name=cfg['start_name'], node=remap[start], lat=nodes[start][0], lon=nodes[start][1]),
               travel=cfg['travel'], lifts_open='08:30', lifts_close=cfg['close'], km=round(km),
               lifts=sum(1 for e in out_edges if e['k'] == 'l'),
               source='© OpenStreetMap-bijdragers (ODbL) · OpenSkiMap · AWS Terrain Tiles')
    p = os.path.join(ROOT, 'app', 'data', f'{aid}.json')
    json.dump(out, open(p, 'w'), ensure_ascii=False, separators=(',', ':'))
    print(aid, 'start', cfg['start_name'], '| km piste', round(km, 1), '| liften', out['lifts'], '| hutten', len(huts), '| bytes', os.path.getsize(p))
    print('  liften:', sorted({e['n'] for e in out_edges if e['k'] == 'l'}))

if __name__ == '__main__':
    for a in (sys.argv[1:] or AREAS):
        main(a)
