"""Funparks en speciale plekken voor de kaart: data/specials.json.

Bronnen:
- OpenSkiMap (runs met 'snow_park' of 'sled'): data/osm_parks.json. Opnieuw ophalen met --fetch (groot bestand, wordt gestreamd).
- Pistenamen uit OSM: Funpark, Speed Check, Zeitmessstrecke, Weltcup-/FIS-pistes.
"""
import json, math, os, re, sys, urllib.request
ROOT = os.path.join(os.path.dirname(__file__), '..')
D = os.path.join(ROOT, 'data')
S, W, N, E = 47.18, 13.15, 47.42, 13.63

def fetch():
    out = []
    with urllib.request.urlopen(urllib.request.Request('https://tiles.openskimap.org/geojson/runs.geojson', headers={'User-Agent': 'skiplanner/1.0'})) as r:
        for line in r:
            line = line.decode().strip().rstrip(',')
            if not line.startswith('{'): continue
            try: f = json.loads(line)
            except ValueError: continue
            u = f.get('properties', {}).get('uses', [])
            if not any(x in u for x in ('snow_park', 'sled')): continue
            c = f['geometry']['coordinates']
            while isinstance(c[0][0], list): c = c[0]
            pts = c if isinstance(c[0], list) else [c]
            la = sum(p[1] for p in pts) / len(pts); lo = sum(p[0] for p in pts) / len(pts)
            if S <= la <= N and W <= lo <= E:
                out.append(dict(name=f['properties'].get('name'), uses=u, lat=la, lon=lo))
    json.dump(out, open(os.path.join(D, 'osm_parks.json'), 'w'), ensure_ascii=False, indent=1)

def dist(a, b):
    return math.hypot((a['lat'] - b['lat']) * 111320, (a['lon'] - b['lon']) * 75500)

def main():
    if '--fetch' in sys.argv: fetch()
    raw = json.load(open(os.path.join(D, 'osm_parks.json')))
    out = []
    # snowparks: stukken binnen 900 m samen; naam van het benoemde stuk
    parks = [p for p in raw if 'snow_park' in p['uses']]
    groups = []
    for p in parks:
        g = next((g for g in groups if any(dist(p, q) < 900 for q in g)), None)
        (g.append(p) if g else groups.append([p]))
    for g in groups:
        name = next((q['name'] for q in g if q['name']), None) or 'Snowpark'
        named = [q for q in g if q['name']] or g
        out.append(dict(k='park', n=name, lat=round(sum(q['lat'] for q in named) / len(named), 6),
                        lon=round(sum(q['lon'] for q in named) / len(named), 6), info='Funpark / snowpark: schansen, rails en boxen'))
    # rodelbanen: één punt per naam per 1,5 km
    for p in raw:
        if 'sled' not in p['uses']: continue
        nm = next((x.strip() for x in (p['name'] or '').split(',') if 'rodel' in x.lower()), None) or (p['name'] or 'Rodelbaan').split(',')[0]
        if any(o['k'] == 'sled' and o['n'] == nm and dist(o, p) < 1500 for o in out): continue
        out.append(dict(k='sled', n=nm, lat=round(p['lat'], 6), lon=round(p['lon'], 6), info='Rodelbaan (met de slee, apart van de pistes)'))
    # speciale pistes uit de pistenamen
    KIND = [(re.compile(r'fun ?park', re.I), 'park', 'Funpark'),
            (re.compile(r'speed ?check|zeitmess', re.I), 'speed', 'Snelheidsmeting: meet hoe snel je gaat'),
            (re.compile(r'weltcup|world ?cup|\bfis\b|fis-', re.I), 'race', 'Wedstrijdpiste (Weltcup / FIS)')]
    for f in ('pistes.json', 'obertauern/pistes.json'):
        for e in json.load(open(os.path.join(D, f)))['elements']:
            t = e.get('tags', {}); n = t.get('name') or t.get('piste:name') or ''
            if t.get('piste:type') != 'downhill' or not e.get('geometry'): continue
            if n.lower().startswith(('zur ', 'verbindung')): continue
            for rx, k, info in KIND:
                if rx.search(n):
                    g = e['geometry']; m = g[len(g) // 2]
                    cand = dict(k=k, n=n, lat=round(m['lat'], 6), lon=round(m['lon'], 6), info=info)
                    if not any(o['k'] == k and (o['n'] == n or dist(o, cand) < (1000 if k == 'race' else 400)) for o in out): out.append(cand)
                    break
    json.dump(out, open(os.path.join(D, 'specials.json'), 'w'), ensure_ascii=False, indent=1)
    import collections
    print(len(out), dict(collections.Counter(o['k'] for o in out)))
    for o in out:
        if o['k'] != 'sled': print(' ', o['k'], o['n'], o['lat'], o['lon'])

if __name__ == '__main__':
    main()
