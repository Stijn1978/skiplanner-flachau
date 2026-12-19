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
