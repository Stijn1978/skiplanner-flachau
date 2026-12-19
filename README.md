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
python3 tools/fetch_labels.py    # bergtoppen en dorpen -> data/labels.json
python3 tools/make_basemap.py    # reliëfkaart + labels -> app/data/*-relief.jpg (na de exports)
node app/test/plan.test.mjs      # routeplanner testen (3 gesimuleerde dagen)
```

Bronnen: © OpenStreetMap-bijdragers (ODbL), OpenSkiMap, AWS Terrain Tiles, snow-space.com (huttengids).

## Kaart (`app/js/map.js`)

Werkt offline, zonder kaarttegels. Ze ziet eruit als een pistekaart:
- winters reliëf met schaduw en hoogtelijnen per 100 m, gemaakt uit de hoogtedata
- bergtoppen met hoogte, en dorpen
- pistes in hun kleur, met hun nummer
- liften met naam, en blokjes voor dal- en bergstation
- horeca met pictogrammen: restaurant/hut in oranje, après-ski/bar in roze, café in bruin

Hoe verder je inzoomt, hoe meer labels er verschijnen (pistenummers, liftnamen, namen van hutten). Labels die elkaar zouden overlappen worden verborgen. Met de knop Legende zet je lagen aan of uit; die keuze wordt onthouden.

## Uitstapdagen

Zauchensee–Flachauwinkl (start dalstation Highliner I) en Obertauern (start Zentralbahn). In de app aan/uit te zetten via "Uitstapdagen tonen"; voortgang wordt per gebied apart bewaard.

## Routeplanner (`app/js/planner.js`)

- Netwerk: elk kaartpunt is een knoop; pistes lopen bergaf (richting gecontroleerd met hoogtedata), liften bergop, G-Link en Panorama Link in beide richtingen. Oefenliftjes worden niet gebruikt.
- Dag = voormiddag (eindigt bij een hut op de berg voor de lunch) + namiddag (eindigt aan starjet 1). Bij "hele dag" wordt 55/45 verdeeld.
- Kiest telkens de piste met de meeste *nieuwe* kilometers per minuut, binnen het km-budget en zodat jullie vóór de liftsluiting thuis zijn. Al gedane pistes mogen als verbinding, maar kosten extra.
- Toont ski-km, lift-km en elk stuk te voet met afstand.
- Tempo-instelling (rustig/normaal/sportief); standaard 4,2 m/s gemiddeld op de piste en 3 min wachten per lift.

## Dagritme (planner)

- **Voor- & namiddag** of **Hele dag**: jij kiest de km. De voormiddag eindigt in een hut op de berg (uiterlijk om "Lunch om"), de namiddag om "Einde om".
- **Dagritme**: de planner vult de tijd zelf: van de start tot de lunch, en na de lunch tot het einde van de dag.
- Om de ±75 min een pauze (standaard 20 min) in een hut op de route. De lunch duurt standaard 1 uur, rond 13:00.
- **Einde van de dag**:
  - **Après-ski**: om 16:00 in een après-ski van waaruit je zonder lift naar het hotel skiet. Na de après-ski toont de app hoe lang de afdaling naar het hotel is.
  - **Hotel**: terug aan starjet 1.
- **Zwarte pistes**:
  - **Af en toe** (standaard): hoogstens ±15 % van de km, en zwart wordt minder graag gekozen.
  - **Geen**: geen zwarte pistes, tenzij een zwart verbindingsstuk de enige weg is.
  - **Graag**: geen beperking.
- Zijn alle pistes van een gebied al gedaan, dan kiest de planner ook pistes van vorige dagen, maar nooit twee keer dezelfde op één dag.

## Route volgen en gedane pistes

- **Start: volg de route** zet de gps aan. Afgelegde stukken van de route kleuren groen en een balk toont waar je bent en wat er volgt.
- Een piste waarvan je 80 % hebt afgelegd, wordt automatisch afgevinkt.
- Gedane pistes zijn groen op de kaart. Tik op een piste om ze zelf aan of uit te vinken.
- Het plan van vandaag blijft bewaard als je de app sluit.

## Groep delen (Firebase)

- Posities gaan elke 60 seconden naar de groep, zolang de app open is.
- Iedereen zet zelf **Mijn positie delen** aan of uit. Zet je het uit, dan verdwijnt je positie voor de anderen.
- Gedane pistes zijn één gedeelde lijst voor de hele groep.

Instellen, eenmalig, met een privé Google-account:
1. Maak een project op https://console.firebase.google.com (Google Analytics mag uit).
2. Kies **Build → Authentication → Get started → Sign-in method → Anonymous → Enable**.
3. Kies **Build → Realtime Database → Create database**. Neem de locatie België (europe-west1) en start in *locked mode*.
4. Plak bij **Rules** deze regels en klik op **Publish**:
   ```json
   { "rules": { "groups": { "$g": { ".read": "auth != null", ".write": "auth != null" } } } }
   ```
5. Ga naar **Projectinstellingen → Jouw apps → Web (</>)**, registreer de app en kopieer `firebaseConfig`.
6. Plak die gegevens in `app/js/firebase-config.js`, in de plaats van `null`.

De groepscode staat in hetzelfde bestand. Wie de app via dezelfde link opent, zit in dezelfde groep.
