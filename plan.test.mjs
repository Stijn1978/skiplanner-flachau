import { Planner, fromSec } from '../js/planner.js';
import { readFileSync } from 'node:fs';
const net = JSON.parse(readFileSync(new URL('../data/net.json', import.meta.url)));
const P = new Planner(net);
const C = { easy: 'blauw', intermediate: 'rood', advanced: 'zwart', novice: 'blauw', freeride: 'route' };
function show(title, r, done) {
  const S = P.summarize([...r.am.steps, ...r.pm.steps]);
  console.log(`\n=== ${title}: ski ${r.km.toFixed(1)} km · lift ${r.liftKm.toFixed(1)} km · te voet ${r.walkM} m · ${fromSec(r.am.t0)}–${fromSec(r.pm.t1)} · lunch ${r.lunch?.n} (${fromSec(r.am.t1)})`);
  for (const l of S.legs) console.log(`  ${fromSec(l.t0)} ${l.k === 'l' ? '↑' : l.k === 'w' ? '🚶' : '↓'} ${l.name} ${l.k === 'p' || l.k === 'r' ? C[l.d] || '' : ''} ${(l.len / 1000).toFixed(2)} km`);
  console.log('  hutten onderweg:', S.huts.map(h => h.n).join(', '));
  const newKm = [...r.today].filter(e => !done.has(e)).reduce((a, e) => a + net.edges[e].len, 0) / 1000;
  return newKm;
}
let done = new Set();
for (const [d, cfg] of [[1, { kmAM: 12, kmPM: 10 }], [2, { kmDay: 30 }], [3, { kmAM: 15, kmPM: 15 }]]) {
  const r = P.planDay({ ...cfg, done, seed: d });
  const nk = show(`Dag ${d} ${JSON.stringify(cfg)}`, r, done);
  console.log(`  nieuwe pistes: ${nk.toFixed(1)} km`);
  if (r.am.end !== r.lunch?.node) throw new Error('voormiddag eindigt niet bij lunchhut');
  if (r.pm.end !== net.base.node && !(r.apres && r.apres.node === r.pm.end && r.descent)) throw new Error('dag eindigt niet bij hotel of après-ski met afdaling');
  if (r.pm.t1 > 16 * 3600 + 5 * 60) throw new Error('dag eindigt na 16:00');
  console.log(`  einde: ${r.apres ? 'après-ski ' + r.apres.n + ', dan ' + r.descent.km.toFixed(1) + ' km afdaling zonder lift' : 'hotel'} · pauzes: ${[...r.am.pauses, ...r.pm.pauses].map(p => p.hut.n + ' ' + fromSec(p.t0)).join(', ')} · zwart ${r.blackKm.toFixed(1)} km`);
  if (Math.abs(r.km - (cfg.kmDay ?? cfg.kmAM + cfg.kmPM)) > 6) console.warn('  ! km wijkt sterk af');
  r.today.forEach(e => done.add(e));
}
// ski naar: van Alpendorf-top naar het hotel
const L = net.edges.findIndex(e => e.n === 'Alpendorf Gondelbahn');
const top = net.segs.filter(s => s[2] === L).at(-1)[1];
const st = P.skiTo(top, net.base.node, '14:30');
console.log('\nSki naar hotel vanaf Gondl Stubn:', st.minutes, 'min,', st.km.toFixed(1), 'km ski');
console.log(P.summarize(st.steps).legs.filter(l => l.k === 'l').map(l => l.name).join(' → '));
console.log('OK');

// uitstapdagen
for (const id of ['zauchensee', 'obertauern']) {
  const n = JSON.parse(readFileSync(new URL(`../data/${id}.json`, import.meta.url)));
  const Q = new Planner(n);
  const r = Q.planDay({ kmAM: 12, kmPM: 10, done: new Set() });
  const s = Q.summarize([...r.am.steps, ...r.pm.steps]);
  console.log(`\n${n.name}: ski ${s.skiKm.toFixed(1)} km · lift ${s.liftKm.toFixed(1)} km · te voet ${s.walkM} m · lunch ${r.lunch?.n} · ${fromSec(r.am.t0)}–${fromSec(r.pm.t1)}`);
  console.log('  liften:', s.legs.filter(l => l.k === 'l').map(l => l.name).join(' → '));
  if (r.pm.end !== n.base.node && !(r.apres && r.descent)) throw new Error(id + ': eindigt niet aan startpunt of après-ski');
}
// dagritme-modus en zonder zwart
const R = P.planDay({ done: new Set(), seed: 3 });
console.log(`\nDagritme: ski ${R.km.toFixed(1)} km · lunch ${R.lunch?.n} ${fromSec(R.am.t1)} · einde ${fromSec(R.pm.t1)} ${R.apres?.n || 'hotel'}`);
if (R.am.t1 < 12 * 3600 || R.am.t1 > 13 * 3600 + 60) throw new Error('dagritme: lunch niet rond 13:00');
const N = P.planDay({ kmAM: 15, kmPM: 12, black: 'none', done: new Set(), seed: 4 });
if (N.blackKm > 0.6) throw new Error('zonder zwart toch ' + N.blackKm + ' km zwart');
console.log('OK uitstap');

// huttentocht: binnen de km, meerdere stops, lunch rond 13:00, vermeden hutten nooit
const CR = P.planCrawl({ km: 15, stopMin: 20 });
console.log(`\nHuttentocht 15 km: ski ${CR.km.toFixed(1)} km · ${CR.stops.length} stops + après ${CR.apres?.n} · einde ${fromSec(CR.am.t1)}`);
console.log('  ' + CR.stops.map(s => fromSec(s.t0) + ' ' + s.hut.n + (s.lunch ? ' (lunch)' : '')).join(' | '));
if (CR.km > 15 * 1.1) throw new Error('huttentocht: te veel km');
if (CR.stops.length < 8) throw new Error('huttentocht: te weinig stops');
const ls = CR.stops.find(s => s.lunch);
if (!ls || ls.t0 < 12 * 3600 || ls.t0 > 14 * 3600) throw new Error('huttentocht: geen lunch rond 13:00');
P.avoid = new Set(CR.stops.slice(0, 4).map(s => s.hut));
const C2 = P.planCrawl({ km: 15 }), D2 = P.planDay({ kmAM: 15, kmPM: 12, done: new Set() });
const used = [...C2.stops.map(s => s.hut), C2.apres, D2.lunch, D2.apres, ...D2.am.pauses.map(p => p.hut), ...D2.pm.pauses.map(p => p.hut)];
if (used.some(h => P.avoid.has(h))) throw new Error('vermeden hut toch ingepland');
P.avoid = new Set();
console.log('OK huttentocht');

// slecht weer: hoge pistes mijden
P.lowMode = true;
const W = P.planDay({ kmAM: 12, kmPM: 10, done: new Set(), seed: 5 });
const hi = [...W.am.steps, ...W.pm.steps].filter(s => P.isPiste(s.ei) && Math.max(P.net.nodes[s.a][2], P.net.nodes[s.b][2]) > P.highEle).reduce((a, s) => a + P.net.segs[s.si][3], 0) / 1000;
P.lowMode = false;
const W0 = P.planDay({ kmAM: 12, kmPM: 10, done: new Set(), seed: 5 });
const hi0 = [...W0.am.steps, ...W0.pm.steps].filter(s => P.isPiste(s.ei) && Math.max(P.net.nodes[s.a][2], P.net.nodes[s.b][2]) > P.highEle).reduce((a, s) => a + P.net.segs[s.si][3], 0) / 1000;
console.log(`\nSlecht weer (grens ${P.highEle} m): ${hi.toFixed(1)} km hoog (normaal ${hi0.toFixed(1)} km), totaal ${W.km.toFixed(1)} km`);
if (hi > hi0 * 0.8) throw new Error('slecht weer: niet lager gepland');
console.log('OK weer');

// statistieken: een gesimuleerd gps-spoor langs een geplande dag (1 fix per seconde, met wat ruis)
import { Tracker, emptyDay, summary } from '../js/stats.js';
{
  const T = new Tracker(net), day = emptyDay(), D = P.planDay({ kmAM: 12, kmPM: 10, done: new Set(), seed: 2 });
  const steps = [...D.am.steps, ...D.pm.steps], base = Date.UTC(2027, 0, 25) - 3600e3;   // 0:00 lokale tijd (CET)
  let rnd = 7; const noise = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647 - 0.5) * 0.00006;
  let last = null;
  for (const st of steps) {
    const path = P.net.segs[st.si][5] || [st.a, st.b];
    const pts = path[0] === st.a ? path : [...path].reverse();
    if (last && st.t0 > last.t + 1) for (let t = last.t + 1; t < st.t0; t++) T.add({ lat: last.la + noise(), lon: last.lo + noise(), acc: 8, t: base + t * 1000, speed: 0 }, day);
    const dur = Math.max(1, st.t1 - st.t0);
    for (let t = 0; t < dur; t++) {
      const f = t / dur * (pts.length - 1), i = Math.min(Math.floor(f), pts.length - 2), r = f - i;
      const [a1, o1] = P.net.nodes[pts[i]], [a2, o2] = P.net.nodes[pts[i + 1] ?? pts[i]];
      T.add({ lat: a1 + (a2 - a1) * r + noise(), lon: o1 + (o2 - o1) * r + noise(), acc: 8, t: base + (st.t0 + t) * 1000, speed: null }, day);
    }
    const [la, lo] = P.net.nodes[pts[pts.length - 1]]; last = { la, lo, t: st.t1 };
  }
  const s = summary(day), ref = P.summarize(steps);
  console.log(`\nStatistiek: ski ${s.skiKm} km (plan ${ref.skiKm.toFixed(1)}), lift ${s.liftKm} km (plan ${ref.liftKm.toFixed(1)}), ${s.downM} hm, ${s.runs} afdalingen, max ${s.maxKmh} km/u, gem. ${s.avgKmh}, ski ${s.skiMin} min, lift ${s.liftMin}, pauze ${s.pauseMin}, eerste lift ${Math.floor(s.firstLift / 60)}:${String(s.firstLift % 60).padStart(2, '0')}, snelste: ${s.best?.name} ${s.best?.kmh} km/u`);
  if (Math.abs(s.skiKm - ref.skiKm) > ref.skiKm * 0.3) throw new Error('statistiek: ski-km wijkt te veel af');
  if (Math.abs(s.liftKm - ref.liftKm) > ref.liftKm * 0.3) throw new Error('statistiek: lift-km wijkt te veel af');
  if (s.runs < 5) throw new Error('statistiek: te weinig afdalingen');
  console.log('OK statistiek');
}

// doel van de dag: lunch in een gekozen hut of in een deel van het gebied
{
  const alp = net.sectors.findIndex(s => s.startsWith('St. Johann'));
  const r1 = P.planDay({ kmAM: 12, kmPM: 10, done: new Set(), goal: P.sectorHuts(alp) });
  if (r1.lunch?.s !== alp) throw new Error('lunch niet in de gekozen sector: ' + r1.lunch?.n);
  const hut = P.lunchHuts.find(h => h.s === net.sectors.findIndex(s => s.startsWith('Wagrain – Grafenberg'))) || P.lunchHuts[5];
  const r2 = P.planDay({ kmAM: 12, kmPM: 10, done: new Set(), goal: [hut] });
  if (r2.lunch !== hut) throw new Error('lunch niet in de gekozen hut');
  console.log(`\nDoel sector: lunch ${r1.lunch.n} (${net.sectors[alp]}) · doel hut: lunch ${r2.lunch.n}, ${fromSec(r2.am.t1)}`);
  console.log('OK doel');
}

// zon opzoeken: meer pistemeters in de zon dan zonder (data/sun.json, tools/make_sun.py)
{
  const sun = JSON.parse(readFileSync(new URL('../data/sun.json', import.meta.url)));
  const Q = new Planner(net); Q.setSun(sun, sun.areas.main);
  const share = on => { Q.sunOn = on; let x = 0; for (let s = 1; s <= 3; s++) { const r = Q.planDay({ kmAM: 15, kmPM: 12, seed: s }); x += Q.sunShare([...r.am.steps, ...r.pm.steps]); } return x / 3; };
  const off = share(false), on = share(true);
  if (!(on > off + 0.05)) throw new Error(`zon opzoeken helpt niet: ${off} → ${on}`);
  console.log(`\nZon: ${Math.round(off * 100)}% van de pistemeters in de zon, met “zon opzoeken” ${Math.round(on * 100)}%`);
  console.log('OK zon');
}
