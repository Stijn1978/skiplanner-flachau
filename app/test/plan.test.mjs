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
  if (r.pm.end !== net.base.node) throw new Error('dag eindigt niet bij hotel');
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
  if (r.pm.end !== n.base.node) throw new Error(id + ': eindigt niet aan startpunt');
}
console.log('OK uitstap');
