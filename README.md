# Skiplanner Flachau

App voor 8 vrienden, skireis Snow Space Salzburg (23–30 januari 2027), hotel Waidmannsheil (Flachau, starjet 1).

## Mappen

| Map | Inhoud |
|---|---|
| `data/` | Ruwe en verwerkte data: OSM-pistes, liften, horeca, hoogtetegels, `network.json`, `area.json`, officiële huttengids |
| `tools/` | Python-scripts die de data opbouwen (zie hieronder) |
| `guide/` | Gebiedsgids (statische pagina) |
| `app/` | De app (installeerbare web-app, werkt offline) |

## Data opnieuw opbouwen

```bash
python3 tools/fetch_dem.py       # hoogtetegels downloaden (niet in de repository)
python3 tools/build_network.py   # pistes + liften + hoogte -> data/network.json
python3 tools/make_area.py       # sectoren, hutten (incl. officiële gids) -> data/area.json
python3 tools/connections.py     # liftvolgorde hotel <-> sectoren
python3 tools/export_app.py      # compact netwerk voor de app -> app/data/net.json
python3 tools/build_network.py obertauern   # uitstapgebied Obertauern (data in data/obertauern/)
python3 tools/export_excursion.py           # uitstapdagen -> app/data/zauchensee.json, obertauern.json
node app/test/plan.test.mjs      # routeplanner testen (3 gesimuleerde dagen)
```

Bronnen: © OpenStreetMap-bijdragers (ODbL), OpenSkiMap, AWS Terrain Tiles, snow-space.com (huttengids).

## Uitstapdagen

Zauchensee–Flachauwinkl (start dalstation Highliner I) en Obertauern (start Zentralbahn). In de app aan/uit te zetten via "Uitstapdagen tonen"; voortgang wordt per gebied apart bewaard.

## Routeplanner (`app/js/planner.js`)

- Netwerk: elk kaartpunt is een knoop; pistes lopen bergaf (richting gecontroleerd met hoogtedata), liften bergop, G-Link en Panorama Link in beide richtingen. Oefenliftjes worden niet gebruikt.
- Dag = voormiddag (eindigt bij een hut op de berg voor de lunch) + namiddag (eindigt aan starjet 1). Bij "hele dag" wordt 55/45 verdeeld.
- Kiest telkens de piste met de meeste *nieuwe* kilometers per minuut, binnen het km-budget en zodat jullie vóór de liftsluiting thuis zijn. Al gedane pistes mogen als verbinding, maar kosten extra.
- Toont ski-km, lift-km en elk stuk te voet met afstand.
- Tempo-instelling (rustig/normaal/sportief); standaard 4,2 m/s gemiddeld op de piste en 3 min wachten per lift.

## Groepsposities (te doen)

- Elke 30 s een positie-update (afgesproken).
- Voorstel backend: **Supabase** (gratis): tabel `positions` + Realtime, tabel `done_runs` voor gedeelde voortgang.
- iPhone (5 van de 8): een web-app deelt alleen locatie zolang ze open staat. Voor delen op de achtergrond: gratis app **OwnTracks** (iOS + Android) in HTTP-modus naar een Supabase Edge Function; de app toont die posities ook.
