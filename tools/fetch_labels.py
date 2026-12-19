"""Bergtoppen en dorpen voor de kaart: data/labels.json.

Eerst via Overpass (alle benoemde toppen); lukt dat niet, dan via Nominatim met de lijst
namen hieronder. Hoogte komt uit OSM of anders uit de hoogtetegels.
"""
import json, os, sys, time, urllib.request, urllib.parse
ROOT = os.path.join(os.path.dirname(__file__), '..')
sys.path.insert(0, os.path.dirname(__file__))
BOXES = [(47.25, 13.15, 47.42, 13.51), (47.225, 13.49, 47.29, 13.63)]
UA = {'User-Agent': 'skiplanner/1.0'}
PEAKS = ['Grießenkareck', 'Grafenberg', 'Sonntagskogel', 'Hirschkogel', 'Gernkogel', 'Mooskopf', 'Strimskogel',
         'Gamskogel', 'Lackenkogel', 'Roßkopf', 'Rosskopf', 'Zehnerkarspitze', 'Seekarspitze', 'Gamsleitenspitze',
         'Hundskogel', 'Grünwaldkopf', 'Schaidberg', 'Kesselspitze', 'Plattenspitze', 'Glöcknerin', 'Steinfeldspitze',
         'Schwarzkopf', 'Penkkopf', 'Saukarkopf', 'Hochgründeck', 'Kitzstein', 'Sattelkopf', 'Kreuzkogel', 'Seekopf',
         'Wurmwand', 'Labenkogel', 'Lackenspitze', 'Mosermandl', 'Faulkogel', 'Hochfeind', 'Spirzinger', 'Kogel',
         'Tauernkarleitenspitze', 'Hochkopf', 'Achterkogel', 'Hahnbalzköpfl', 'Schwarzwand', 'Gründegg']
PLACES = ['Flachau', 'Wagrain', 'St. Johann im Pongau', 'Alpendorf', 'Flachauwinkl', 'Kleinarl', 'Zauchensee',
          'Obertauern', 'Reitdorf', 'Altenmarkt im Pongau', 'Untertauern', 'Tweng', 'Plankenau']

def inside(la, lo):
    return any(s <= la <= n and w <= lo <= e for s, w, n, e in BOXES)

def overpass():
    q = '[out:json][timeout:90];(' + ''.join(
        f'node["natural"="peak"]["name"]({s},{w},{n},{e});node["place"~"^(town|village|hamlet)$"]["name"]({s},{w},{n},{e});'
        for s, w, n, e in BOXES) + ');out;'
    req = urllib.request.Request('https://overpass-api.de/api/interpreter',
                                 data=urllib.parse.urlencode({'data': q}).encode(), headers=UA)
    out = []
    for el in json.load(urllib.request.urlopen(req, timeout=120))['elements']:
        t = el['tags']
        try: ele = round(float(t.get('ele', '').replace(',', '.').split(' ')[0]))
        except ValueError: ele = None
        out.append(dict(n=t['name'], k='peak' if t.get('natural') == 'peak' else t['place'],
                        lat=round(el['lat'], 6), lon=round(el['lon'], 6), ele=ele))
    return out

def nominatim():
    out, seen = [], set()
    for kind, names in (('peak', PEAKS), ('place', PLACES)):
        for nm in names:
            url = ('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&bounded=1&viewbox=13.15,47.42,13.63,47.22&q='
                   + urllib.parse.quote(nm))
            res = json.load(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40))
            time.sleep(1.1)  # gebruiksregels Nominatim: max 1 verzoek per seconde
            res.sort(key=lambda r: r['category'] != 'place')  # dorpskern vóór gemeentegrens
            for r in res:
                if r['name'].startswith('Bezirk'): continue
                r['name'] = r['name'].replace('Sankt ', 'St. ')
                la, lo = float(r['lat']), float(r['lon'])
                ok = (r['category'] == 'natural' and r['type'] == 'peak') if kind == 'peak' else \
                     (r['category'] == 'place' and r['type'] in ('town', 'village', 'hamlet', 'suburb')) or \
                     (r['category'] == 'boundary' and r['type'] == 'administrative')
                key = (r['name'], round(la, 2), round(lo, 2)) if kind == 'peak' else r['name']
                if ok and inside(la, lo) and key not in seen:
                    seen.add(key)
                    out.append(dict(n=r['name'], k='peak' if kind == 'peak' else ('town' if r['type'] == 'administrative' else r['type']),
                                    lat=round(la, 6), lon=round(lo, 6), ele=None))
    return out

try:
    labels = overpass(); src = 'Overpass'
except Exception as ex:
    print('Overpass niet bereikbaar (', ex, ') → Nominatim')
    labels = nominatim(); src = 'Nominatim'

# hoogte invullen uit de hoogtetegels waar OSM ze niet geeft
import numpy as np
from make_basemap import sample
for l in labels:
    if l['ele'] is None:
        l['ele'] = round(float(sample(np.array([[l['lat']]]), np.array([[l['lon']]]))[0, 0]))
json.dump(labels, open(os.path.join(ROOT, 'data', 'labels.json'), 'w'), ensure_ascii=False, indent=0)
print(src, len(labels), 'labels:', ', '.join(f"{l['n']} {l['ele']}" for l in labels))
