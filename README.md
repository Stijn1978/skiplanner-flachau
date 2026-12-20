# Skiwi – skiplanner Flachau


App-icoon: `app/icons/icon.svg` (een kiwischijf met spiegelende skibril die op ski's een steile berg afcarvet, nachtblauwe hemel); PNG-versies voor iPhone (180), Android (192, 512) en browser (32).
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
python3 tools/make_specials.py   # funparks, rodelbanen, snelheidsmeting, wedstrijdpistes -> data/specials.json
python3 tools/make_basemap.py    # reliëfkaart + labels + specials -> app/data/*-relief.jpg (na de exports)
python3 tools/make_sun.py        # zon/schaduw per pistestuk (eind januari, 8:30–16:30) -> app/data/sun.json (na de exports)
python3 tools/encrypt_team.py    # leden (private/members.json + groep.webp) -> app/data/team.enc (versleuteld)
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

## Van en naar het hotel
- Elke dag start in het hotel: het veld **Vertrek hotel** is het uur waarop je buiten stapt.
- Snow Space: ±150 m te voet naar starjet 1 (±4 min), ook terug.
- Zauchensee: auto ±15 min (±11 km) naar de Highliner I in Flachauwinkl, plus ±15 min parkeren en skischoenen. Terug ±25 min.
- Obertauern: auto ±45 min (±40 km, via Radstadt en de B99) naar de Zentralbahn, plus ±15 min. Terug ±55 min.
- De dagplanning toont een regel *Vertrek hotel* en een regel *Terug naar het hotel* met het aankomstuur. Bij een uitstap staan er knoppen voor de route in Google Maps. Met après-ski rekent de app ±1 uur extra.
- De tijden staan in `ACCESS` bovenaan het deel *skigebieden* in `app/js/app.js`.

## Ski naar en doel van de dag
- Bovenaan **Vandaag**: een grote knop **Ski naar het hotel** (bij een uitstap: naar de auto) en een keuzelijst **Ski naar…** met dorpen en dalstations, toppen en alle hutten. De route start waar je nu bent (gps).
- Op de kaart staat ook een hotelknop; op het tabblad Hutten een ronde hotelknop rechtsonder.
- In de dagplanning: **Doel vandaag**. Kies een deel van het gebied (bv. St. Johann – Alpendorf) of een bepaalde hut. De route gaat erheen en de lunch valt daar; daarna terug naar het hotel of de après-ski. Bij een huttentocht telt het doel niet.

## Locatie delen alleen in het skigebied
- Je positie gaat alleen naar de groep binnen Snow Space Salzburg (met het hotel), Zauchensee–Flachauwinkl en Obertauern, met ±2 km marge (`SKI_ZONES` in `app/js/group.js`).
- Verlaat je het gebied, dan verdwijnt je positie meteen bij de anderen. Kom je terug, dan deelt de app weer, als *Mijn positie delen* aan staat.

## Skipassen (tab Groep)
- **Skipas toevoegen**: neem een foto van de achterkant van de pas. De app leest het kaartnummer (23 cijfers bij Ski amadé) uit de foto, op de gsm zelf, zonder internet. Controleer het nummer en bewaar.
- Per pas: van wie, kaartnummer, soort pas en geldigheid, plus de foto (tik erop om ze groot te tonen, bv. aan de kassa).
- **Skiline** kopieert het nummer en opent skiline.cc. Daar plak je het nummer om liftritten, hoogtemeters en skidagen te zien. Skiline heeft geen openbare koppeling, dus de app kan die cijfers niet zelf ophalen.
- Alles staat alleen op dit toestel (`passes` in localStorage), niet in Firebase.
- De tekstherkenning staat in `app/vendor/tesseract/` (tesseract.js, Apache 2.0, ±7 MB). Ze wordt pas geladen bij de eerste foto.

## SOS en hotel
- Tab **SOS**: noodnummers per soort probleem (ongeval, politie en brandweer, dokter, schade en verlies), elk met een knop om meteen te bellen.
- *Waar ben ik?* toont je gps-positie met de dichtstbijzijnde piste, lift en hut, plus een Duitse zin om voor te lezen aan de hulpdienst. Met de knop deel je je locatie.
- Hotelkaart: adres, receptie bellen, route, website en *Ski naar het hotel*. Per persoon kun je een kamernummer invullen; dat wordt gedeeld via Firebase (`rooms`) en staat ook in de ledenlijst.
- Verder: je eigen reisverzekering (alleen op dit toestel) en de leden met telefoon en bloedgroep.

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
- **Bijsturen:** lopen jullie 20 min of meer voor of achter op het schema, dan stelt de app voor de rest van de route aan te passen (minder of meer km; lunch en einde blijven). Maximaal 3 voorstellen per dag, minstens 45 min ertussen. Aanpassingen blijven bewaard.
- Geplande stops (pauze, lunch, après) worden automatisch als *bezocht* gemarkeerd.

## Weer

Tab **Weer**: Open-Meteo (gratis, zonder sleutel), dal en top van het gebied, 16 dagen vooruit, op de gsm bewaard en elk uur ververst.
Temperatuur, wind en rukwind boven, zicht, verse sneeuw (24 u) en zon. Bij rukwind ≥ 60 km/u of ≥ 3 uur mist boven houdt de planner de route lager
(pistes en liften boven ±55 % tussen dal en top worden gemeden; in Flachau ±1500 m). Uit te zetten met het vinkje in de weerkaart.

## Zon en schaduw

- `tools/make_sun.py` rekent voor elk pistestuk uit of het in de zon ligt, elk half uur van 8:30 tot 16:30, voor 26 januari 2027:
  stand van de zon (NOAA) + hoogtemodel (AWS Terrain Tiles, ±13 m). Schaduw van de helling zelf én van bergen ertegenover (tot 15 km).
  Resultaat: `app/data/sun.json` (een bitmasker per segment, ±22 kB). De zonnestand verschuift in één week maar een paar minuten.
- Tab **Weer**, kaart *Zon & schaduw*: kaart met de pistes in geel (zon) of blauwgrijs (schaduw), een schuif om het uur te kiezen,
  en per sector het deel van de pistes in de zon ’s ochtends, ’s middags en in de namiddag (welke flanken). Wolken: bewolking per uur uit Open-Meteo.
- Planner, schakelaar **Zon opzoeken** (standaard aan): pistes die op dat uur in de schaduw liggen tellen zwaarder door, ook als verbinding;
  zonnige pistes worden liever gekozen (Flachau: ±70 % → ±97 % van de pistemeters in de zon). In het dagverloop staat per afdaling *zon*, *half* of *schaduw*.
  Bij grijs weer (gem. ≥ 80 % bewolking of mist) staat het vanzelf uit.

## Webcams

Tab **Cams**: de webcams van Snow Space Salzburg (Flachau Flying Cam, Achterjet, Flying Mozart 360°, Grafenberg, Gernkogel) als stilstaand beeld
van snow-space.com (elke 10 min vers, tik voor groot) met een knop **Live** naar feratel/Panomax. Plus links naar Zauchensee en Obertauern.

## Aftellen

Bovenaan *Vandaag* telt een klok af naar zaterdag 23 januari 2027. Tijdens de reis staat er *dag X van 8*, daarna verdwijnt hij.

## Statistieken en badges (tab Stats)

- **Mijn skidag:** de app neemt je gps-spoor op (schakelaar *Mijn skidag opnemen*) en rekent: km afdaling en lift, hoogtemeters, afdalingen,
  topsnelheid, gemiddelde snelheid, tijd skiën/lift/pauze, eerste lift, snelste afdaling (met pistenaam). Per dag en voor de hele week.
  Alleen zolang de app open is: cijfers van je horloge kan je zelf invullen (die gaan voor). Persoonlijk: niet gedeeld, geen klassement.
- **Badges:** 15 uitdagingen (Hermann Maier, alle zwarte pistes, huttenkoning, 100 km/u, 5 000 hm op een dag…) met voortgangsbalk.

## Horloge (Apple Watch, Garmin, Huawei)

- **Naar horloge (GPX)** bij het dagplan: de route van vandaag als GPX (spoor + punten bij elke lift, piste en hut, met geplande tijd).
  Garmin: openen in Garmin Connect → *Koersen* → naar het horloge sturen; het horloge navigeert langs de route.
  Apple Watch: via een horloge-app die GPX-routes kan volgen (bv. WorkOutDoors). Huawei: in Huawei Health bij modellen die route-import kennen.
- Tijdens **volg de route** geeft de app een melding bij elke nieuwe lift of piste ("Volgende: Lift starjet 2"); de gsm stuurt meldingen door naar het horloge.
  Beperking: een web-app krijgt alleen gps en meldingen zolang ze open is (vooral op iPhone).

## Dorst!

Tab om samen een rondje te bestellen. Eén persoon kan voor iedereen invullen: kies bovenaan een lid (of *+ iemand*) en tik + / − bij de dranken
(bier, radler, Weißbier groot/klein, Williams, Jagatee, Bombardino, schnaps, koffie, frisdrank, wijn…). Bovenaan staat het totaal om voor te lezen aan de ober,
met de bierglazen van wie wat wil. *Geleverd: nieuwe ronde* wist de bestelling (alles uit de pot, dus geen afrekening per persoon). Gedeeld via Firebase (`groups/{code}/order`), anders op de gsm zelf.

## Huttentocht

Vierde modus in de planner: zoveel mogelijk hutten en bars op één dag binnen het aantal km afdaling dat je opgeeft (liften tellen niet mee).
Elke stop duurt 10–30 min; rond de lunch wordt één restaurant de lunchstop. Einde in een après-ski (zonder lift naar het hotel) of aan het hotel.
Hutten waar de groep al was, komen minder snel aan bod.

## Hutten: bezocht en sterren

Tik op een hut (kaart, hutlijst of dagverloop): *We zijn hier geweest* en 1–5 sterren per persoon. Op de kaart: groen vinkje = bezocht, ★ = gemiddelde.
Gemiddeld 1 of 2 sterren: de planner slaat die hut voortaan over (lunch, pauze, après-ski, huttentocht). Gedeeld via Firebase (`groups/{code}/huts`).

## Kaart: speciale plekken

Funparks, rodelbanen, snelheidsmeting en wedstrijdpistes (paarse/donkere vierkantjes), aan/uit via de legende. Knop 🏠 = snelste weg naar het hotel.

## Leden (Houtemse Ski-Freunde)

De ledenlijst (naam, telefoon, bloedgroep, groepsfoto) staat **versleuteld** in `app/data/team.enc` (AES-GCM, PBKDF2-SHA256, 600 000 rondes).
De bron staat in `private/` en gaat nooit naar GitHub (zie `.gitignore`). In de app: tab *Groep* → groepswachtwoord → *Dit ben ik*.
Dan heb je je naam en vaste bierglaskleur; de lijst toont wie zijn positie deelt, met *Bel* en *Ski naar*, plus 112 / 140 (bergredding).
Lid wijzigen: `private/members.json` aanpassen en `python3 tools/encrypt_team.py` opnieuw draaien.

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
