import { Planner, fromSec, toSec } from './planner.js';
import { SkiMap, esc, ICON, HUT_STYLE, SPECIAL_STYLE, hutKind, personIcon } from './map.js';
import { Group, COLORS, INTERVAL, inSkiArea } from './group.js';
import { Sync } from './sync.js';
import { Tracker, emptyDay, summary } from './stats.js';
import { fetchWeather, daySummary, days, wxLabel, cloudAt } from './weather.js';
import * as pass from './skipass.js';

const $ = s => document.querySelector(s);
const DIFF = { easy: 'blauw', novice: 'blauw', intermediate: 'rood', advanced: 'zwart', freeride: 'skiroute' };
const DCOL = { easy: 'var(--blue)', novice: 'var(--blue)', intermediate: 'var(--red)', advanced: 'var(--black)', freeride: '#e07a00' };
const RANK = { easy: 1, novice: 0, intermediate: 2, advanced: 3, freeride: 2 };
const km = (m, d = 1) => (m / 1000).toFixed(d).replace('.', ',');
const today = () => new Date().toISOString().slice(0, 10);

// ---------- opslag (per toestel) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem('ski.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ski.' + k, JSON.stringify(v)); } catch { /* privémodus */ } },
};
const S = {
  me: store.get('me', { id: crypto.randomUUID?.() || String(Math.random()).slice(2), name: '', color: COLORS[0] }),
  done: new Set(),          // edge-indexen van gedane pistes (huidig gebied)
  area: 'main',
  exc: store.get('exc', false),
  form: store.get('form', null),
  seed: 1,
  follow: false, progress: -1,
};
store.set('me', S.me);

let net, P, bigMap, miniMap, plan = null, planSteps = [], group;
const sync = new Sync();

// ---------- gedane pistes: bewaard als vaste sleutels (OSM-id), gedeeld via Firebase ----------
const doneKey = id => id === 'main' ? 'done' : 'done.' + id;
const keyOf = ei => String(net.edges[ei].o ?? 'i' + ei);
let eiOfKey = new Map();
function loadDone() {
  eiOfKey = new Map(net.edges.map((e, i) => [String(e.o ?? 'i' + i), i]));
  const raw = store.get(doneKey(S.area), []);
  // oudere versies bewaarden edge-indexen (getallen)
  S.done = new Set(raw.map(k => typeof k === 'number' ? k : eiOfKey.get(String(k))).filter(i => i != null && net.edges[i]));
}
function saveDone() { store.set(doneKey(S.area), [...S.done].map(keyOf)); }
function markDone(eis) {
  const add = [...eis].filter(ei => !S.done.has(ei) && (net.edges[ei].k === 'p' || net.edges[ei].k === 'r'));
  if (!add.length) return [];
  add.forEach(ei => S.done.add(ei)); saveDone();
  sync.markDone(S.area, add.map(keyOf), S.me.name).catch(() => {});
  doneChanged();
  return add;
}
function doneChanged() { bigMap?.showDone(S.done); miniMap?.showDone(S.done); renderProgress(); checkBadges(); }
function subscribeDone() {
  if (!sync.configured) return;
  const area = S.area, mine = [...S.done].map(keyOf);
  sync.markDone(area, mine, S.me.name).catch(() => {});          // wat dit toestel al had, ook delen
  sync.onDone(area, keys => {
    if (area !== S.area) return;
    S.done = new Set(keys.map(k => eiOfKey.get(k)).filter(i => i != null));
    saveDone(); doneChanged();
  });
}

// ---------- hutten: bezocht en sterren (per persoon, gedeeld via Firebase) ----------
const hutKey = h => (h.n + '_' + Math.round(h.lat * 1e4) + '_' + Math.round(h.lon * 1e4)).replace(/[.#$\[\]\/\s]+/g, '-');
let hutMine = store.get('huts', {});   // { sleutel: { v: 'datum bezocht', r: 1–5 } }
let hutGroup = {};                     // { sleutel: { persoonId: { v, r, n } } }
function hutRecs(k) {
  const g = { ...(hutGroup[k] || {}) };
  if (hutMine[k]) g[S.me.id] = { ...hutMine[k], n: S.me.name }; else delete g[S.me.id];
  return g;
}
function infoOf(k) {
  const recs = hutRecs(k), rs = Object.values(recs).map(x => x.r).filter(Boolean);
  const avg = rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : 0;
  return { v: Object.values(recs).some(x => x.v), avg, n: rs.length, mine: hutMine[k] || {}, bad: rs.length > 0 && avg < 2.5, recs };
}
const hutInfo = h => infoOf(hutKey(h));
// hutten met gemiddeld 1 of 2 sterren: niet meer inplannen
const badKeys = () => new Set([...new Set([...Object.keys(hutMine), ...Object.keys(hutGroup)])].filter(k => infoOf(k).bad));
const seenKeys = () => new Set([...new Set([...Object.keys(hutMine), ...Object.keys(hutGroup)])].filter(k => infoOf(k).v));
function setHut(h, patch) {
  const k = hutKey(h), rec = { ...(hutMine[k] || {}), ...patch };
  for (const f of ['v', 'r']) if (!rec[f]) delete rec[f];
  if (Object.keys(rec).length) hutMine[k] = rec; else delete hutMine[k];
  store.set('huts', hutMine);
  sync.setHut(k, S.me.id, hutMine[k] ? { ...hutMine[k], n: S.me.name || '' } : null).catch(() => {});
  hutsChanged();
}
function hutsChanged() {
  bigMap?.showHuts(net.huts, i => hutInfo(net.huts[i]));
  drawHuts?.(); checkBadges();
  $('#result')?.querySelectorAll('.hchip').forEach(b => { const m = b.querySelector('.hm'); if (m) m.outerHTML = hutMark(net.huts[+b.dataset.hut]); });
}
const fmtStars = a => a.toFixed(1).replace('.0', '').replace('.', ',');
const hutMark = h => { const f = hutInfo(h); return `<span class="hm">${f.v ? '<span class="hstat v">✓</span>' : ''}${f.avg ? `<span class="hstat ${f.bad ? 'bad' : 's'}">★${fmtStars(f.avg)}</span>` : ''}</span>`; };
function subscribeHuts() {
  if (!sync.configured) return;
  for (const [k, rec] of Object.entries(hutMine)) sync.setHut(k, S.me.id, { ...rec, n: S.me.name || '' }).catch(() => {});
  sync.onHuts(v => { hutGroup = v; hutsChanged(); });
}

// ---------- skigebieden ----------
// hoe we vanuit het hotel aan de eerste lift geraken (en terug). 'start' in het formulier = vertrek uit het hotel.
const ACCESS = {
  main: { how: 'walk', to: 4, back: 4, m: 150, from: 'starjet 1',
    say: 'Hotel Waidmannsheil ligt ±150 m van het dalstation van starjet 1: ±4 min te voet met de ski\'s op de schouder.' },
  zauchensee: { how: 'car', drive: 15, to: 30, back: 25, km: 11, from: 'Highliner I (Flachauwinkl)',
    say: 'Met de auto via de B163/A10 naar Flachauwinkl (±11 km, ±15 min), parking aan de Highliner I. Reken ±15 min extra voor parkeren en skischoenen aan (terug: ±10 min).' },
  obertauern: { how: 'car', drive: 45, to: 60, back: 55, km: 40, from: 'Zentralbahn (Obertauern centrum)',
    say: 'Met de auto via Radstadt en de B99 over de Tauernpas (±40 km, ±45 min, sneeuwkettingen in de auto). Reken ±15 min extra voor parkeren en skischoenen aan (terug: ±10 min).' },
};
const access = () => ACCESS[S.area] || ACCESS.main;
const skiStart = f => fromSec(toSec(f.start || '09:00') + access().to * 60);    // eerste lift = vertrek hotel + heenweg
const AREAS = { main: 'data/net.json', zauchensee: 'data/zauchensee.json', obertauern: 'data/obertauern.json' };
const cache = {};
// zon en schaduw per pistestuk (tools/make_sun.py): eind januari, elk half uur van 8:30 tot 16:30
let sunJ;
const sunData = () => sunJ ??= fetch('data/sun.json').then(r => r.ok ? r.json() : null).catch(() => null);
async function setArea(id) {
  if (!cache[id]) { const n = await (await fetch(AREAS[id])).json(); cache[id] = { net: n, P: new Planner(n) }; }
  if (!cache[id].sun) { const j = await sunData(); if (j?.areas?.[id]) { cache[id].P.setSun(j, j.areas[id]); cache[id].sun = j.areas[id]; } }
  S.area = id; net = cache[id].net; P = cache[id].P;
  loadDone();
  plan = null; planSteps = []; setFollow(false); $('#result').innerHTML = '';
  const kmTot = Math.round(net.edges.filter(e => e.k === 'p' || e.k === 'r').reduce((a, e) => a + e.len, 0) / 1000);
  $('#status').textContent = `${net.name || 'Snow Space Salzburg'} · ${kmTot} km piste · ${net.huts.length} hutten · start ${net.base.name}`;
  { const A = access(); $('#travel').hidden = false; $('#travel').textContent = (S.area === 'main' ? '' : 'Uitstapdag, vertrek vanaf het hotel: ') + A.say + ` Heen ±${A.to} min, terug ±${A.back} min: dat zit in de dagplanning.`; }
  if (bigMap) { bigMap = null; if (!$('#v-map').hidden) ensureBigMap(); }
  drawHuts?.(); renderProgress(); subscribeDone(); if ($('#goal')) fillDest();
  if (group) loadWeather();
}
// ---------- bestemmingen: dorpen/dalstations, toppen, delen van het gebied, hutten ----------
const VILLAGES = { main: [['Flachau – starjet 1 (hotel)', 344], ['Flachau – spacejet 1', 250], ['Wagrain – Flying Mozart', 1611], ['Wagrain – Grafenbergbahn', 3268],
  ['St. Johann – Alpendorf', 2858], ['Flachauwinkl – Shuttleberg', 2587]] };
function liftEnds() {             // per sector: laagste dalstation en hoogste bergstation van een lift
  const low = {}, high = {};
  for (const [a, b, ei] of net.segs) {
    const e = net.edges[ei]; if (e.k !== 'l' || e.s == null) continue;
    if (!low[e.s] || net.nodes[a][2] < net.nodes[low[e.s].node][2]) low[e.s] = { node: a, lift: e.n };
    if (!high[e.s] || net.nodes[b][2] > net.nodes[high[e.s].node][2]) high[e.s] = { node: b, lift: e.n };
  }
  return { low, high };
}
function destinations() {
  const { low, high } = liftEnds(), out = { dal: [], top: [] };
  out.dal = VILLAGES[S.area] ? VILLAGES[S.area].map(([n, node]) => ({ n, node }))
    : Object.entries(low).map(([s, v]) => ({ n: `${net.sectors[s]} – dal ${v.lift}`, node: v.node }));
  out.top = Object.entries(high).map(([s, v]) => ({ n: `${net.sectors[s]} – top ${v.lift} (${net.nodes[v.node][2]} m)`, node: v.node }));
  return out;
}
const hutOptions = () => net.sectors.map((s, si) => { const hs = net.huts.map((h, i) => [h, i]).filter(([h]) => h.s === si).sort((x, y) => x[0].n.localeCompare(y[0].n));
  return hs.length ? `<optgroup label="Hut · ${esc(s)}">${hs.map(([h, i]) => `<option value="h:${i}">${esc(h.n)}${h.apres ? ' (après-ski)' : ''}</option>`).join('')}</optgroup>` : ''; }).join('');
function fillDest() {
  const g = $('#goal'), keep = g.value;
  g.innerHTML = `<option value="">Vrij: de planner kiest</option><optgroup label="Deel van het gebied">${net.sectors.map((s, i) => `<option value="s:${i}">${esc(s)}</option>`).join('')}</optgroup>${hutOptions()}`;
  g.value = [...g.options].some(o => o.value === keep) ? keep : '';
  const d = destinations(), q = $('#skito');
  q.innerHTML = `<option value="">Ski naar…</option><optgroup label="Dorpen en dalstations">${d.dal.map(x => `<option value="n:${x.node}">${esc(x.n)}</option>`).join('')}</optgroup>
    <optgroup label="Toppen">${d.top.map(x => `<option value="n:${x.node}">${esc(x.n)}</option>`).join('')}</optgroup>${hutOptions()}`;
  $('#skihomebig').textContent = S.area === 'main' ? '🏠 Ski naar het hotel' : '🚗 Ski naar de auto (' + net.base.name.split(' (')[0] + ')';
}
// doel van de dag -> lijst lunchhutten (hut-sleutel blijft geldig na herladen: index binnen het gebied)
function goalHuts(goal) {
  if (!goal) return null;
  if (goal.startsWith('h:')) { const h = net.huts[+goal.slice(2)]; return h ? [h] : null; }
  if (goal.startsWith('s:')) return P.sectorHuts(+goal.slice(2));
  return null;
}
function goalLabel(goal) {
  if (goal?.startsWith('h:')) return net.huts[+goal.slice(2)]?.n;
  if (goal?.startsWith('s:')) return net.sectors[+goal.slice(2)];
  return null;
}
function initSkiTo() {
  $('#skihomebig').onclick = () => { ensureBigMap(); skiTo(net.base.node, net.base.name, { home: true }); };
  $('#skito').onchange = e => {
    const v = e.target.value; e.target.value = ''; if (!v) return;
    ensureBigMap();
    if (v.startsWith('h:')) { const h = net.huts[+v.slice(2)]; skiTo(h.node, h.n); }
    else { const node = +v.slice(2), d = destinations(), x = [...d.dal, ...d.top].find(y => y.node === node); skiTo(node, x?.n || 'bestemming'); }
  };
  $('#fabhome').onclick = $('#skihomebig').onclick;
}
function initAreas() {
  const sync_ = () => {
    $('#areas').hidden = !S.exc; $('#exc').checked = S.exc;
    if (!S.exc && S.area !== 'main') { $('#a-main').checked = true; setArea('main'); }
  };
  $('#exc').onchange = e => { S.exc = e.target.checked; store.set('exc', S.exc); sync_(); };
  document.querySelectorAll('input[name=area]').forEach(r => r.onchange = () => setArea(r.value));
  sync_();
}
let drawHuts = null;

async function boot() {
  sync.onStatus = () => renderGroup();
  group = new Group({ me: S.me, sync: sync.configured ? sync : null, onChange: renderGroup, onFix: onFix });
  await setArea('main');
  restoreForm();
  initCountdown(); fillDest(); initSkiTo(); renderPasses(); initDrinks(); initStats(); initRooms(); initTabs(); initAreas(); initPlan(); initGroup(); initHuts(); renderTeam(); renderProgress();
  restorePlan(); subscribeHuts(); checkBadges();
  if (store.get('sharing', false)) group.setSharing(true);
  if ('serviceWorker' in navigator && location.protocol === 'https:' && !location.hostname.endsWith('claude.ai')) navigator.serviceWorker.register('sw.js').catch(() => {});
}

// ---------- tabs ----------
function initTabs() {
  document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => show(b.dataset.v));
  const v = location.hash.slice(1); if (['plan', 'map', 'wx', 'cams', 'drink', 'group', 'huts', 'done', 'sos'].includes(v)) show(v);
  addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h) show(h, false); });
}
function show(v, push = true) {
  document.querySelectorAll('.view').forEach(s => s.hidden = s.id !== 'v-' + v);
  document.querySelectorAll('.tabs button').forEach(b => b.dataset.v === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  if (push && location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
  if (v === 'map') ensureBigMap();
  group?.need('map', v === 'map');      // op de kaart altijd tonen waar je bent
  if (v === 'done') { renderProgress(); renderStats(); }
  if (v === 'drink') { forKey = null; renderDrinks(); }   // bij openen van Dorst! staat het altijd eerst op jezelf
  group?.need('sos', v === 'sos');      // positie voor de hulpdiensten
  if (v === 'sos') renderSOS();
  if (v === 'wx') renderSun();
  if (v === 'cams') renderCams();
  $('#fabhome').hidden = v !== 'huts';   // grote hotelknop altijd bij de hand (op Vandaag staat hij bovenaan)
}

// ---------- planner ----------
const FIELDS = ['goal', 'kmAM', 'kmPM', 'kmDay', 'kmCrawl', 'stop', 'start', 'lunchAt', 'lunch', 'endAt', 'pause', 'tempo', 'black'];
function formVals() {
  const mode = document.querySelector('input[name=mode]:checked').value;
  return { mode, end: $('#e-apres').checked ? 'apres' : 'hotel',
    kmAM: +$('#kmAM').value, kmPM: +$('#kmPM').value, kmDay: +$('#kmDay').value, kmCrawl: +$('#kmCrawl').value, stop: +$('#stop').value,
    start: $('#start').value || '09:00', lunchAt: $('#lunchAt').value || '13:00', lunch: +$('#lunch').value,
    goal: $('#goal').value || '', endAt: $('#endAt').value || '16:00', pause: +$('#pause').value, tempo: +$('#tempo').value, black: $('#black').value, sun: $('#sunplan').checked };
}
function restoreForm() {
  const f = S.form; if (!f) return toggleMode();
  const m = document.querySelector(`input[name=mode][value=${f.mode || 'half'}]`); if (m) m.checked = true;
  $('#e-apres').checked = f.end !== 'hotel'; $('#e-hotel').checked = f.end === 'hotel';
  for (const k of FIELDS) if (f[k] != null && $('#' + k)) $('#' + k).value = f[k];
  $('#sunplan').checked = f.sun !== false;
  toggleMode();
}
function toggleMode() {
  const mode = document.querySelector('input[name=mode]:checked').value;
  $('#halfrow').hidden = mode !== 'half'; $('#dayrow').hidden = mode !== 'day'; $('#fillhint').hidden = mode !== 'fill';
  $('#crawlrow').hidden = $('#crawlhint').hidden = mode !== 'crawl';
}
function initPlan() {
  document.querySelectorAll('input[name=mode]').forEach(r => r.onchange = toggleMode);
  $('#planform').onsubmit = e => { e.preventDefault(); S.seed = 1; runPlan(); };
  $('#again').onclick = () => { S.seed++; runPlan(); };
}
function planOpts(f, done) {
  const o = { done, startTime: skiStart(f), lunchAt: f.lunchAt, lunchMin: f.lunch, endAt: f.endAt, end: f.end,
    black: f.black, pauseMin: f.pause, pauseEvery: f.pause ? 75 : 9999, seed: S.seed };
  o.goal = goalHuts(f.goal);
  if (f.mode === 'day') o.kmDay = f.kmDay; else if (f.mode === 'half') Object.assign(o, { kmAM: f.kmAM, kmPM: f.kmPM });
  return o;
}
function runPlan() {
  const f = formVals(); f.low = wxLow(); f.grey = wxGrey(); S.form = f; store.set('form', f);
  $('#go').textContent = 'Bezig…';
  setTimeout(() => {              // UI eerst laten tekenen
    makePlan(f, new Set(S.done));
    store.set('plan', { date: today(), area: S.area, form: f, seed: S.seed, done: [...plan.doneAtStart].map(keyOf), avoid: [...plan.avoid], seen: [...plan.seen], progress: -1, follow: false });
    S.progress = -1; setFollow(false);
    $('#go').textContent = 'Plan route';
    renderPlan(f);
  }, 20);
}
// avoid/seen: sleutels van slecht gescoorde en al bezochte hutten op het moment van plannen (zelfde plan na herladen)
function makePlan(f, done, avoid = badKeys(), seen = seenKeys()) {
  P.tempo = f.tempo;
  P.avoid = new Set(net.huts.filter(h => avoid.has(hutKey(h))));
  P.lowMode = !!f.low;                       // slecht weer: lager blijven
  P.sunOn = f.sun !== false && !f.grey;      // zon opzoeken, behalve op een grijze dag
  plan = f.mode === 'crawl'
    ? P.planCrawl({ km: f.kmCrawl || 15, done, startTime: skiStart(f), lunchAt: f.lunchAt, lunchMin: f.lunch, endAt: f.endAt, end: f.end,
        black: f.black, stopMin: f.stop || 20, seed: S.seed, like: h => seen.has(hutKey(h)) ? 0.6 : 1 })   // liefst hutten waar we nog niet waren
    : P.planDay(planOpts(f, done));
  plan.doneAtStart = done; plan.avoid = avoid; plan.seen = seen; plan.form = f;
  planSteps = [...plan.am.steps, ...plan.pm.steps];
}
// het plan van vandaag terugzetten na het herladen van de app (zelfde invoer = zelfde route)
async function restorePlan() {
  const sp = store.get('plan', null);
  if (!sp || sp.date !== today()) return;
  if (sp.area !== S.area) { if (sp.area !== 'main') { S.exc = true; store.set('exc', true); initAreas(); $('#a-' + sp.area).checked = true; } await setArea(sp.area); }
  S.seed = sp.seed;
  makePlan(sp.form, new Set(sp.done.map(k => eiOfKey.get(k)).filter(i => i != null)), new Set(sp.avoid || []), new Set(sp.seen || []));
  for (const a of sp.adjust || []) { plan = buildAdjusted(plan, a); planSteps = [...plan.am.steps, ...plan.pm.steps]; }
  S.progress = sp.progress ?? -1;
  renderPlan(sp.form);
  if (sp.follow) setFollow(true);
}
function savePlanState() {
  const sp = store.get('plan', null); if (!sp || !plan) return;
  sp.progress = S.progress; sp.follow = S.follow; store.set('plan', sp);
}

function legsToRows(legs) {      // afdalingen samenvoegen tot één blok tussen twee liften
  const rows = [];
  for (const l of legs) {
    if (l.k === 'l') { rows.push({ type: 'lift', t0: l.t0, name: l.name, len: l.len, liftType: l.t }); continue; }
    if (l.k === 'w') { if (l.len >= 50) rows.push({ type: 'walk', t0: l.t0, len: l.len }); continue; }   // kortere stukjes: wel geteld, niet getoond
    let r = rows[rows.length - 1];
    if (!r || r.type !== 'run') { r = { type: 'run', t0: l.t0, len: 0, names: [], d: l.d, sunL: 0 }; rows.push(r); }
    r.len += l.len;
    if (P.sun && l.ei != null) r.sunL += l.len * P.sunAt(l.ei, l.t0);
    if ((RANK[l.d] ?? 0) > (RANK[r.d] ?? 0)) r.d = l.d;
    if (l.len >= 150 && l.name !== 'piste' && !r.names.some(n => n.name === l.name)) r.names.push({ name: l.name, d: l.d, r: net.edges[l.ei]?.r });
  }
  return rows;
}
// pictogram van een hut/bar, zoals op de kaart; tik = op de kaart tonen
const hutChip = i => { const h = net.huts[i], [col, ic] = HUT_STYLE[hutKind(h)];
  return `<button type="button" class="hchip" data-hut="${i}"><svg viewBox="-9 -9 18 18" aria-hidden="true"><circle r="8.5" fill="${col}"/><g class="ico">${ICON[ic]}</g></svg>${esc(h.n)}${hutMark(h)}</button>`; };
const hutsLine = r => r.huts?.length ? `<div class="hchips">${r.huts.map(hutChip).join('')}</div>` : '';
const refBadge = (r, d) => r ? `<span class="refb ${d || ''}">${esc(r)}</span>` : '';
function rowHtml(r) {
  if (r.type === 'lift') return `<li><time>${fromSec(r.t0)}</time><i class="ic lift"></i><div><b>${esc(r.name)}</b><small>lift · ${km(r.len)} km</small>${hutsLine(r)}</div></li>`;
  if (r.type === 'walk') return `<li><time>${fromSec(r.t0)}</time><i class="ic walk"></i><div><b>${r.len} m te voet</b><small>ski's af of schuiven</small>${hutsLine(r)}</div></li>`;
  if (r.type === 'stop') return `<li class="stop"><time>${fromSec(r.t0)}</time><i class="ic ${r.lunch ? 'lunch' : hutKind(r.hut) === 'rest' ? 'pause' : 'apres'}"></i><div><b>Stop ${r.n}${r.lunch ? ' · lunch' : ''}: <button type="button" class="hchip inl" data-hut="${net.huts.indexOf(r.hut)}">${esc(r.hut.n)}${hutMark(r.hut)}</button></b><small>${r.min} min · ${r.hut.ele} m · ${HUT_STYLE[hutKind(r.hut)][2].toLowerCase()}</small></div></li>`;
  if (r.type === 'pause') return `<li class="stop"><time>${fromSec(r.t0)}</time><i class="ic pause"></i><div><b>Pauze: ${esc(r.hut.n)}</b><small>${r.min} min · ${r.hut.ele} m</small></div></li>`;
  if (r.type === 'lunch') return `<li class="stop"><time>${fromSec(r.t0)}</time><i class="ic lunch"></i><div><b>Lunch: ${esc(r.hut.n)}</b><small>${r.hut.ele} m · ${r.min} min${r.hut.desc ? ' · ' + esc(r.hut.desc.slice(0, 90)) + '…' : ''}</small></div></li>`;
  if (r.type === 'apres') return `<li class="stop"><time>${fromSec(r.t0)}</time><i class="ic apres"></i><div><b>Après-ski: ${esc(r.hut.n)}</b><small>${r.descent ? `daarna ${km(r.descent.km * 1000)} km afdaling naar ${S.area === 'main' ? 'starjet 1' : 'het dal'}, zonder lift (±${r.descent.minutes} min)` : 'aan het startpunt'}</small></div></li>`;
  if (r.type === 'go') { const A = access(); return `<li class="stop"><time>${fromSec(r.t0)}</time><i class="ic ${A.how === 'car' ? 'car' : 'walk'}"></i><div><b>Vertrek hotel → ${esc(A.from)}</b><small>${A.how === 'car' ? `auto ±${A.drive} min (±${A.km} km) + parkeren en skischoenen · eerste lift ±${fromSec(r.t1)}` : `±${A.m} m te voet, ±${A.to} min`}</small>${A.how === 'car' ? `<div class="btns"><a class="btnlink" href="https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(HOTEL.addr)}&destination=${net.base.lat},${net.base.lon}&travelmode=driving" target="_blank" rel="noopener">Route heen</a></div>` : ''}</div></li>`; }
  if (r.type === 'back') { const A = access(); return `<li class="stop"><time>${fromSec(r.t0)}</time><i class="ic ${A.how === 'car' ? 'car' : 'walk'}"></i><div><b>Terug naar het hotel · aankomst ±${fromSec(r.t1)}</b>${r.apres ? '<small>(gerekend met ±1 uur après-ski)</small>' : ''}<small>${A.how === 'car' ? `skischoenen uit en ±${A.drive} min met de auto${r.apres ? ' · wie rijdt, drinkt niet bij de après-ski' : ''}` : `±${A.m} m te voet vanaf starjet 1, ±${A.back} min`}</small>${A.how === 'car' ? `<div class="btns"><a class="btnlink" href="https://www.google.com/maps/dir/?api=1&origin=${net.base.lat},${net.base.lon}&destination=${encodeURIComponent(HOTEL.addr)}&travelmode=driving" target="_blank" rel="noopener">Route terug</a></div>` : ''}</div></li>`; }
  if (r.type === 'home') return `<li class="stop"><time>${fromSec(r.t0)}</time><i class="ic home"></i><div><b>Terug aan ${esc(net.base.name)}</b></div></li>`;
  const names = r.names.length ? r.names.map(n => `<span class="pill" style="box-shadow:inset 3px 0 0 ${DCOL[n.d]}">${refBadge(n.r, n.d)}${esc(n.name)}</span>`).join('') : '<span class="pill">verbindingspiste</span>';
  const sf = P.sun && r.len ? r.sunL / r.len : null;
  const sunTag = sf == null ? '' : sf >= 0.67 ? ' <span class="suntag sun">☀︎ zon</span>' : sf >= 0.34 ? ' <span class="suntag half">◐ half</span>' : ' <span class="suntag shade">schaduw</span>';
  return `<li><time>${fromSec(r.t0)}</time><i class="ic" style="background:${DCOL[r.d] || '#888'}"></i><div><b>Afdaling · ${km(r.len)} km</b>${sunTag}<div>${names}</div>${hutsLine(r)}</div></li>`;
}
// vertrek uit het hotel, terug aan het dalstation, aankomst in het hotel (seconden)
function tripTimes(f) {
  const A = access(), leave = toSec(f.start || '09:00');
  let atBase = plan.pm.t1;
  if (plan.apres) atBase += 60 * 60 + (plan.descent ? plan.descent.minutes * 60 : 0);   // ±1 uur après-ski, dan afdalen naar het dal
  return { leave, atBase, home: atBase + A.back * 60 };
}
function renderPlan(f) {
  const steps = planSteps;
  const S1 = P.summarize(plan.am.steps), S2 = P.summarize(plan.pm.steps), all = P.summarize(steps);
  const seen = new Set(), segs = P.net.segs, doneStart = plan.doneAtStart;
  const newKm = steps.reduce((a, s) => { const [, , ei, len] = segs[s.si]; if ((net.edges[ei].k === 'p' || net.edges[ei].k === 'r') && !doneStart.has(ei) && !seen.has(s.si)) { seen.add(s.si); return a + len; } return a; }, 0);
  const lunch = plan.lunch, end = fromSec(plan.pm.t1);
  const want = f.mode === 'day' ? f.kmDay : f.mode === 'half' ? f.kmAM + f.kmPM : f.mode === 'crawl' ? f.kmCrawl : null;
  const nHuts = plan.crawl ? plan.stops.length + (plan.apres ? 1 : 0) : 0;
  const pauseRows = p => p.pauses.map((x, j) => ({ type: plan.crawl ? 'stop' : 'pause', n: j + 1, lunch: x.lunch, t0: x.t0, hut: x.hut, min: Math.round((x.t1 - x.t0) / 60) }));
  const byTime = rows => rows.sort((a, b) => a.t0 - b.t0);
  const rows = [...byTime([...legsToRows(S1.legs), ...pauseRows(plan.am)]),
    ...(lunch ? [{ type: 'lunch', hut: lunch, t0: plan.am.t1, min: plan.lunchMin }] : []),
    ...byTime([...legsToRows(S2.legs), ...pauseRows(plan.pm)]),
    plan.apres ? { type: 'apres', hut: plan.apres, t0: plan.pm.t1, descent: plan.descent } : { type: 'home', t0: plan.pm.t1 }];
  const T = tripTimes(f);
  rows.unshift({ type: 'go', t0: T.leave, t1: plan.am.t0 });
  rows.push({ type: 'back', t0: T.atBase, t1: T.home, apres: !!plan.apres });
  // hutten en bars langs de route (binnen ±80 m), bij het stuk van het dagverloop waar je ze voor het eerst passeert
  const hutT = new Map();
  for (const st of steps) {
    const [la, lo] = P.net.nodes[st.b];
    net.huts.forEach((h, i) => { if (!hutT.has(i) && Math.abs(h.lat - la) < .001 && Math.abs(h.lon - lo) < .0015 && distM(h.lat, h.lon, la, lo) < 80) hutT.set(i, st.t0); });
  }
  const stopHuts = new Set(rows.filter(r => r.hut).map(r => net.huts.indexOf(r.hut)));
  for (const [i, t] of [...hutT].sort((a, b) => a[1] - b[1])) {
    if (stopHuts.has(i)) continue;
    let k = -1; rows.forEach((r, j) => { if (r.t0 <= t + 1) k = j; });
    const r = rows[k];
    if (r && ['run', 'lift', 'walk'].includes(r.type)) (r.huts ??= []).push(i);
  }
  // pistes van vandaag, in volgorde
  const order = [], inOrder = new Set();
  for (const s of steps) { const e = net.edges[s.ei]; if ((e.k === 'p' || e.k === 'r') && !inOrder.has(s.ei) && e.len >= 150) { inOrder.add(s.ei); order.push(s.ei); } }
  const early = !plan.crawl && f.mode !== 'fill' && plan.am.t1 < toSec(f.lunchAt) - 45 * 60;
  $('#result').innerHTML = `
    <div class="stats">
      <div><b>${km(all.skiKm * 1000)} km</b><span>afdaling (${km(newKm)} km nieuw)</span></div>
      <div><b>${km(all.liftKm * 1000)} km</b><span>met de lift</span></div>
      ${plan.crawl ? `<div><b>${nHuts} hutten</b><span>huttentocht (${f.stop || 20} min per hut)</span></div>` : `<div><b>${all.walkM} m</b><span>te voet (${all.walks.length}×)</span></div>`}
      <div><b>${fromSec(T.leave)}–${fromSec(T.home)}</b><span>hotel → hotel (skiën ${fromSec(plan.am.t0)}–${end}${plan.apres ? (plan.crawl ? ', einde: ' + esc(plan.apres.n) : ', dan après-ski') : ''})</span></div>
    </div>
    ${want && Math.abs(all.skiKm - want) > 4 ? `<p class="warn">Gevraagd ${want} km, gepland ${km(all.skiKm * 1000)} km: ${plan.crawl ? `met ${f.stop || 20} min per hut en einde om ${f.endAt} past het niet precies. Kies minder tijd per hut of minder km.` : `binnen het dagritme (lunch ${f.lunchAt}, einde ${f.endAt}) past het niet precies.`}</p>` : ''}
    ${f.goal && goalLabel(f.goal) ? (plan.crawl ? `<p class="hint">Doel (${esc(goalLabel(f.goal))}) geldt niet voor een huttentocht.</p>` : `<p class="hint">Doel vandaag: <b>${esc(goalLabel(f.goal))}</b>${plan.lunch ? ` · lunch in ${esc(plan.lunch.n)}` : ''}.</p>`) : ''}
    ${plan.crawl && plan.avoid.size ? `<p class="hint">Overgeslagen (1–2 sterren): ${esc(net.huts.filter(h => plan.avoid.has(hutKey(h))).map(h => h.n).join(', ') || '–')}.</p>` : ''}
    ${early ? `<p class="warn">De voormiddag is al om ${fromSec(plan.am.t1)} klaar. Kies <b>Dagritme</b> om de tijd tot de lunch (${f.lunchAt}) te vullen, of vraag meer km.</p>` : ''}
    ${P.sun && !plan.crawl ? `<p class="hint">☀︎ ${Math.round((P.sunShare(steps) ?? 0) * 100)} % van de pistekilometers ligt op dat uur in de zon (bij helder weer)${f.sun === false ? '. Zet <b>Zon opzoeken</b> aan voor meer zon.' : f.grey ? ', maar er is grijs weer voorspeld: de planner kijkt vandaag niet naar de zon.' : ': de planner zocht de zonnige flanken op.'}</p>` : ''}
    ${f.low ? `<p class="warn">Weer: harde wind of mist boven. De route blijft zoveel mogelijk onder ±${P.highEle} m.</p>` : ''}
    ${plan.adjusted ? `<p class="hint">Route ${plan.adjusted}× aangepast onderweg aan jullie tempo.</p>` : ''}
    ${plan.blackKm > 0.05 ? `<p class="hint">Zwart vandaag: ${km(plan.blackKm * 1000)} km (${Math.round(plan.blackKm / Math.max(all.skiKm, .1) * 100)}%).</p>` : ''}
    <h3 class="sub">Pistes van vandaag</h3>
    <div class="order">${order.map((ei, i) => { const e = net.edges[ei]; return `<span class="pill${doneStart.has(ei) ? ' again' : ''}" style="box-shadow:inset 3px 0 0 ${DCOL[e.d]}"><small>${i + 1}.</small> ${refBadge(e.r, e.d)}${esc(e.n || 'piste')}</span>`; }).join('')}</div>
    <div class="mini"><svg id="mini" role="img" aria-label="Route op de kaart"></svg></div>
    <div class="btns"><button id="follow" class="primary">Start: volg de route</button><button id="toMap">Grote kaart</button><button id="gpx">Naar horloge (GPX)</button></div>
    <h3 class="sub">Dagverloop</h3>
    <p class="hint legendline">${['rest', 'bar', 'apres'].map(k => { const [c, ic, lbl] = HUT_STYLE[k]; return `<span class="lgi"><svg viewBox="-9 -9 18 18" aria-hidden="true"><circle r="8.5" fill="${c}"/><g class="ico">${ICON[ic]}</g></svg>${lbl}</span>`; }).join('')} · tik om op de kaart te zien</p>
    <ol class="tl">${rows.map(rowHtml).join('')}</ol>
    <div class="btns"><button id="markDone">Alle pistes van vandaag afvinken</button></div>
    <p class="hint">Tijden zijn een schatting (tempo “${$('#tempo').selectedOptions[0].text}”, ±3 min wachten per lift). Liften: ${net.lifts_open}–${net.lifts_close}, check ter plaatse. Grijze pistes in de lijst deden jullie al eerder.</p>`;
  miniMap = new SkiMap($('#mini'), net, {});
  miniMap.showDone(S.done);
  miniMap.showRoute(P.geometry(steps));
  miniMap.setProgress(S.progress);
  $('#toMap').onclick = () => { show('map'); bigMap.showRoute(P.geometry(steps)); bigMap.setProgress(S.progress); };
  $('#follow').onclick = () => { setFollow(!S.follow); if (S.follow) show('map'); };
  $('#follow').textContent = S.follow ? 'Stop met volgen' : 'Start: volg de route';
  $('#gpx').onclick = shareGpx;
  $('#result').querySelectorAll('.hchip').forEach(b => b.onclick = e => { e.preventDefault();
    const h = net.huts[+b.dataset.hut]; show('map'); bigMap.center(h.lat, h.lon, 4); onPick({ hut: b.dataset.hut });
  });
  $('#markDone').onclick = () => { const n = markDone(plan.today).length; $('#markDone').textContent = n ? `${n} pistes afgevinkt ✓` : 'Alles was al afgevinkt'; };
}

// ---------- route volgen ----------
function setFollow(on) {
  S.follow = !!on && !!plan;
  if (S.follow && window.Notification?.permission === 'default') Notification.requestPermission().catch(() => {});   // meldingen → ook op het horloge
  group?.need('follow', S.follow);
  if ($('#follow')) $('#follow').textContent = S.follow ? 'Stop met volgen' : 'Start: volg de route';
  if (S.follow) { ensureBigMap(); bigMap.showRoute(P.geometry(planSteps), { fitTo: S.progress < 0 }); bigMap.setProgress(S.progress); }
  renderFollow(); savePlanState();
}
const distM = (la1, lo1, la2, lo2) => Math.hypot((la2 - la1) * 111320, (lo2 - lo1) * 111320 * Math.cos(la1 * Math.PI / 180));
function onFix(rec) {
  recordFix(rec);
  if (!S.follow || !planSteps.length) return;
  const nodes = P.net.nodes, segs = P.net.segs, tol = Math.min(Math.max(40, rec.acc || 0), 90);
  let best = -1, bd = tol;
  const from = Math.max(0, S.progress - 3), to = Math.min(planSteps.length, S.progress + 600);
  for (let i = from; i < to; i++) {
    const [la, lo] = nodes[segs[planSteps[i].si][1]];
    const d = distM(rec.lat, rec.lon, la, lo);
    if (d < bd) { bd = d; best = i; }
  }
  if (best > S.progress) {
    S.progress = best;
    bigMap?.setProgress(best); miniMap?.setProgress(best);
    // pistes waarvan ≥80 % van het geplande stuk afgelegd is: automatisch gedaan
    const tot = new Map(), passed = new Map();
    planSteps.forEach((s, i) => { const L = segs[s.si][3]; tot.set(s.ei, (tot.get(s.ei) || 0) + L); if (i <= best) passed.set(s.ei, (passed.get(s.ei) || 0) + L); });
    const fin = [...passed].filter(([ei, L]) => L >= 0.8 * tot.get(ei)).map(([ei]) => ei);
    const added = markDone(fin);
    for (const [i, h] of planStops()) if (i <= best && !hutInfo(h).mine.v) { setHut(h, { v: today() }); toast(`🍺 ${h.n}: bezocht ✓ · tik de hut op de kaart voor sterren`); }
    if (added.length) {
      const named = [...new Set(added.filter(ei => net.edges[ei].n || net.edges[ei].r).map(ei => (net.edges[ei].r ? net.edges[ei].r + ' ' : '') + (net.edges[ei].n || '')))];
      toast(named.length ? '✓ Gedaan: ' + named.join(' · ') : `✓ ${added.length} piste${added.length > 1 ? 's' : ''} gedaan`);
    }
    savePlanState();
    checkPace();
  }
  renderFollow();
}

// ---------- bijsturen onderweg: sneller of trager dan gepland (maximaal 3 voorstellen per dag) ----------
const MAX_ASK = 3;
const nowSec = () => { if (window.__skiNow != null) return window.__skiNow; const d = new Date(); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds(); };
function checkPace() {
  if (!S.follow || !plan || plan.crawl || S.progress < 0 || !$('#ask').hidden) return;
  let sp = store.get('pace', null); if (!sp || sp.date !== today()) sp = { date: today(), asked: 0 };   // teller per dag, ook bij een nieuw plan
  if (sp.asked >= MAX_ASK) return;
  const now = nowSec(), st = planSteps[S.progress], f = plan.form;
  if (sp.lastAsk && now - sp.lastAsk < 45 * 60) return;           // niet blijven zeuren
  const delay = now - st.t1;                                        // > 0: trager dan gepland
  if (Math.abs(delay) < 20 * 60) return;
  const amLen = plan.am.steps.length, phase = plan.lunch && S.progress < amLen - 1 ? 'am' : 'pm';
  if (toSec(phase === 'am' ? f.lunchAt : f.endAt) - now < 40 * 60) return;   // vlak voor de lunch of het einde: laten zo
  // ons echte tempo tot nu toe (begrensd), voor de rest van de dag
  const t0 = plan.am.t0, pace = Math.min(1.3, Math.max(0.7, (st.t1 - t0) / Math.max(now - t0, 600)));
  // resterende km van dit dagdeel, in verhouding: trager = minder km, sneller = meer (de tijd van de lunch/het einde blijft)
  const legEnd = phase === 'am' ? amLen - 1 : planSteps.length - 1;
  const remKm = planSteps.slice(S.progress + 1, legEnd + 1).reduce((x, s) => x + (P.isPiste(s.ei) ? P.net.segs[s.si][3] : 0), 0) / 1000;
  const remT = Math.max(planSteps[legEnd].t1 - st.t1, 15 * 60), factor = Math.min(1.6, Math.max(0.4, remT / (remT + delay)));
  const a = { phase, upto: S.progress, now, node: st.b, tempo: +(f.tempo * pace).toFixed(2), done: [...S.done].map(keyOf),
              legKm: f.mode === 'fill' ? null : Math.max(1, +(remKm * factor).toFixed(1)) };
  const trial = buildAdjusted(plan, a);
  const kmOld = P.summarize(planSteps).skiKm, kmNew = P.summarize([...trial.am.steps, ...trial.pm.steps]).skiKm;
  if (Math.abs(kmNew - kmOld) < 1.5) return;                        // geen echt verschil: niets vragen
  sp.asked++; sp.lastAsk = now; store.set('pace', sp);
  const m = Math.round(Math.abs(delay) / 60), left = MAX_ASK - sp.asked;
  const el = $('#ask');
  el.innerHTML = `<b>Jullie zitten ${m} min ${delay > 0 ? 'achter op' : 'voor op'} het schema</b>
    <p>Route aanpassen naar <b style="display:inline">${km(kmNew * 1000)} km</b> vandaag (nu ${km(kmOld * 1000)} km)? ${phase === 'am' ? `Lunch blijft rond ${f.lunchAt}` : `Einde blijft rond ${f.endAt}`}.</p>
    <div class="btns"><button class="primary" id="askyes">Ja, aanpassen</button><button id="askno">Nee, zo laten</button></div>
    <p class="hint">${left ? `Nog ${left} voorstel${left > 1 ? 'len' : ''} vandaag.` : 'Laatste voorstel van vandaag.'}</p>`;
  el.hidden = false;
  $('#askno').onclick = () => el.hidden = true;
  $('#askyes').onclick = () => {
    el.hidden = true;
    plan = trial; planSteps = [...plan.am.steps, ...plan.pm.steps];
    const s2 = store.get('plan', {}); (s2.adjust ||= []).push(a); store.set('plan', s2);
    renderPlan(plan.form);
    bigMap?.showRoute(P.geometry(planSteps), { fitTo: false }); bigMap?.setProgress(S.progress);
    renderFollow(); toast(`Route aangepast: ${km(kmNew * 1000)} km vandaag`);
  };
}
// nieuw plan voor de rest van de dag vanaf het punt waar we nu zijn; het afgelegde stuk blijft staan
function buildAdjusted(base, a) {
  const f = base.form, steps = [...base.am.steps, ...base.pm.steps], prefix = steps.slice(0, a.upto + 1);
  const today = new Set(prefix.filter(s => P.isPiste(s.ei)).map(s => s.ei));
  const o = planOpts(f, new Set(a.done.map(k => eiOfKey.get(k)).filter(i => i != null)));
  delete o.kmDay;
  if (a.phase === 'am') { o.kmAM = undefined; o.kmPM = f.mode === 'half' ? f.kmPM : f.mode === 'day' ? f.kmDay * 0.45 : undefined; }
  else o.kmPM = undefined;                    // dagritme: de tijd tot het einde vullen op ons echte tempo
  if (a.legKm != null) o[a.phase === 'am' ? 'kmAM' : 'kmPM'] = a.legKm;
  Object.assign(o, { phase: a.phase, startNode: a.node, startTime: fromSec(a.now), today, lastBreak: a.now - 30 * 60 });
  P.tempo = a.tempo;
  const n = P.planDay(o);
  P.tempo = f.tempo;
  const amLen = base.am.steps.length, shift = (ps, k) => ps.map(p => ({ ...p, at: p.at + k }));
  let am, pm;
  if (a.phase === 'am') {
    am = { ...n.am, t0: base.am.t0, steps: prefix.concat(n.am.steps), pauses: [...base.am.pauses.filter(p => p.at <= a.upto + 1), ...shift(n.am.pauses, prefix.length)] };
    pm = n.pm;
  } else {
    const pre = prefix.slice(amLen);
    am = base.am;
    pm = { ...n.pm, t0: base.pm.t0, steps: pre.concat(n.pm.steps), pauses: [...base.pm.pauses.filter(p => p.at <= a.upto + 1 - amLen), ...shift(n.pm.pauses, pre.length)] };
  }
  const all = [...am.steps, ...pm.steps];
  const blackKm = all.reduce((s, x) => s + (P.isPiste(x.ei) && P.isBlack(x.ei) ? P.net.segs[x.si][3] : 0), 0) / 1000;
  return { ...base, am, pm, lunch: a.phase === 'am' ? n.lunch : base.lunch, apres: n.apres, descent: n.descent,
           today: new Set([...today, ...n.today]), blackKm, adjusted: (base.adjusted || 0) + 1 };
}
// geplande stops (pauze, lunch, huttentocht, après) met de index van de stap waar je aankomt
function planStops() {
  const n = plan.am.steps.length, out = [];
  plan.am.pauses.forEach(p => out.push([p.at - 1, p.hut]));
  if (plan.lunch) out.push([n - 1, plan.lunch]);
  plan.pm.pauses.forEach(p => out.push([n + p.at - 1, p.hut]));
  if (plan.apres) out.push([planSteps.length - 1, plan.apres]);
  return out;
}
function renderFollow() {
  const el = $('#followbar'); if (!el) return;
  el.hidden = !S.follow;
  if (!S.follow) return;
  const segs = P.net.segs, short = st => net.edges[st.ei].k === 'w' && segs[st.si][3] < 60;
  let ci = Math.max(S.progress, 0);
  while (ci > 0 && short(planSteps[ci])) ci--;          // korte wandelstukjes overslaan
  const cur = planSteps[ci];
  const label = st => { const e = net.edges[st.ei]; return e.k === 'l' ? 'lift ' + (e.n || '') : e.k === 'w' ? 'te voet' : (e.r ? e.r + ' ' : '') + (e.n || 'piste'); };
  let next = null;
  for (let i = Math.max(S.progress, 0) + 1; i < planSteps.length; i++) {
    const st = planSteps[i];
    if (st.ei !== cur.ei && !short(st)) { next = st; break; }
  }
  // melding bij elke nieuwe lift/piste: de gsm stuurt ze door naar het horloge (Apple Watch, Garmin, Huawei)
  const nl = next ? label(next) : null;
  if (nl && S.progress >= 0 && nl !== S.lastNote) {
    S.lastNote = nl;
    if (window.Notification?.permission === 'granted') notify('Volgende: ' + nl, `${next.ei !== cur.ei ? 'nu: ' + label(cur) + ' · ' : ''}gepland ${fromSec(next.t0)}`);
  }
  const pct = Math.round((S.progress + 1) / planSteps.length * 100);
  const pos = group.myPos();
  el.innerHTML = `<div><b>${S.progress < 0 ? 'Start: ' + esc(label(planSteps[0])) : 'Nu: ' + esc(label(cur))}</b>
    <small>${next ? `volgende: ${esc(label(next))} (gepland ${fromSec(next.t0)})` : 'einde van de route'} · ${pct}% afgelegd${pos ? '' : ' · wacht op gps…'}</small></div>
    <button id="fstop" aria-label="Stop met volgen">Stop</button>`;
  $('#fstop').onclick = () => setFollow(false);
}
async function notify(title, body) {
  navigator.vibrate?.([200, 100, 200]);
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, { body, tag: 'ski-route', renotify: true, icon: 'icons/icon-192.png', vibrate: [200, 100, 200] });
    else new Notification(title, { body, tag: 'ski-route' });
  } catch { /* geen meldingen op dit toestel */ }
}

// ---------- route als GPX (Garmin Connect, Apple Watch-apps, Huawei Health…) ----------
const xmlEsc = t => String(t).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
function routeGpx() {
  const segs = P.net.segs, nodes = P.net.nodes;
  let trk = '', wpt = '', lastEi = -1, last = -1;
  const pt = (tag, n, inner = '') => { const [la, lo, el] = nodes[n]; return `<${tag} lat="${la.toFixed(6)}" lon="${lo.toFixed(6)}"><ele>${el ?? 0}</ele>${inner}</${tag}>`; };
  for (const st of planSteps) {
    let path = segs[st.si][5]; if (path[0] !== st.a) path = [...path].reverse();
    const e = net.edges[st.ei];
    if (st.ei !== lastEi && (e.k === 'l' || ((e.k === 'p' || e.k === 'r') && e.len >= 150))) {
      const name = e.k === 'l' ? 'Lift ' + (e.n || '') : (e.r ? e.r + ' ' : '') + (e.n || 'piste');
      wpt += pt('wpt', path[0], `<name>${xmlEsc(name.trim())}</name><desc>${fromSec(st.t0)}</desc><sym>${e.k === 'l' ? 'Lift' : 'Ski Resort'}</sym>`);
    }
    lastEi = st.ei;
    for (const n of path) { if (n !== last) trk += pt('trkpt', n); last = n; }
  }
  for (const [i, h] of planStops()) wpt += pt('wpt', planSteps[Math.max(i, 0)].b, `<name>${xmlEsc(h.n)}</name><sym>Restaurant</sym>`);
  const title = `Skiroute ${today()} – ${net.name || 'Snow Space Salzburg'}`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Skiwi" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><name>${xmlEsc(title)}</name></metadata>
${wpt}
<trk><name>${xmlEsc(title)}</name><trkseg>${trk}</trkseg></trk>
</gpx>`;
}
async function shareGpx() {
  const file = new File([routeGpx()], `skiroute-${today()}.gpx`, { type: 'application/gpx+xml' });
  try { if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file], title: 'Skiroute' }); }
  catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('GPX bewaard: open het in de app van je horloge');
}

let toastT;
function toast(msg) { const el = $('#toast'); el.textContent = msg; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, 4000); }

// ---------- grote kaart ----------
function ensureBigMap() {
  if (bigMap) { bigMap.rescale(); return; }
  bigMap = new SkiMap($('#map'), net, { onPick });
  bigMap.showHuts(net.huts, i => hutInfo(net.huts[i]));
  bigMap.showDone(S.done);
  // pictogrammen in de legende, dezelfde als op de kaart
  document.querySelectorAll('#legend [data-layer]').forEach(cb => {
    const st = HUT_STYLE[cb.dataset.layer], dot = cb.parentElement.querySelector('.dotk');
    if (st && dot) dot.outerHTML = `<svg class="lgic" viewBox="-9 -9 18 18" aria-hidden="true"><circle r="8.5" fill="${st[0]}"/><g class="ico">${ICON[st[1]]}</g></svg>`;
    if (cb.dataset.layer === 'fun' && dot) dot.outerHTML = `<svg class="lgic" viewBox="-9 -9 18 18" aria-hidden="true"><rect x="-8.5" y="-8.5" width="17" height="17" rx="4" fill="${SPECIAL_STYLE.park[0]}"/><g class="ico">${ICON.park}</g></svg>`;
  });
  const layers = store.get('layers', {});
  document.querySelectorAll('#legend [data-layer]').forEach(cb => {
    cb.checked = layers[cb.dataset.layer] !== false; bigMap.setLayer(cb.dataset.layer, cb.checked);
    cb.onchange = () => { layers[cb.dataset.layer] = cb.checked; store.set('layers', layers); bigMap.setLayer(cb.dataset.layer, cb.checked); };
  });
  if (S.follow && plan) { bigMap.showRoute(P.geometry(planSteps), { fitTo: false }); bigMap.setProgress(S.progress); }
  renderGroup();
  $('#zin').onclick = () => bigMap.zoom(.7); $('#zout').onclick = () => bigMap.zoom(1 / .7);
  $('#zall').onclick = () => { if (!S.follow) bigMap.showRoute([], { dim: false, fitTo: false }); bigMap.fitAll(); };
  $('#zhome').onclick = () => skiTo(net.base.node, net.base.name, { home: true });
  $('#zme').onclick = () => { const p = group.myPos(); if (p) bigMap.center(p.lat, p.lon); else bigMap.center(net.base.lat, net.base.lon); };
}
function myNode() {
  const p = group.myPos();
  if (p) { const r = P.nearestNode(p.lat, p.lon); if (r.dist < 400) return { node: r.node, gps: true, dist: r.dist }; }
  return { node: net.base.node, gps: false };
}
function skiTo(node, label, { home = false } = {}) {
  const from = myNode();
  const now = new Date(), t = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  show('map');
  if (home && !from.gps) {
    const p = group.myPos();
    sheet(`<h3>Waar ben je?</h3><p>${p ? 'Je bent te ver van de pistes (meer dan 400 m) om een route te maken.' : 'Nog geen gps-positie. Sta locatie toe voor deze app en probeer opnieuw.'}</p><div class="btns"><button id="sclose">Sluiten</button></div>`);
    return;
  }
  // na de liftsluiting: alleen nog afdalen en wandelen
  const late = toSec(t) > toSec(net.lifts_close) - 5 * 60;
  let r = late ? P.skiTo(from.node, node, t, { noLifts: true }) : null, liftsClosed = !!r;
  r ??= P.skiTo(from.node, node, t);
  if (!r) { sheet(`<h3>Geen route gevonden</h3><div class="btns"><button id="sclose">Sluiten</button></div>`); return; }
  if (S.follow) setFollow(false);
  bigMap.showRoute(P.geometry(r.steps));
  const s = P.summarize(r.steps), rows = legsToRows(s.legs);
  const lifts = rows.filter(x => x.type === 'lift').map(x => esc(x.name)).join(' → ');
  const arrive = fromSec(toSec(t) + r.minutes * 60);
  sheet(`<h3>${home ? 'Snelste weg naar het hotel' : 'Naar ' + esc(label)}</h3>${late ? `<p class="warn">${liftsClosed ? 'De liften zijn dicht: deze route gebruikt geen lift.' : `Let op: de liften sluiten om ${net.lifts_close}; deze route heeft er nog een nodig.`}</p>` : ''}<p>±${r.minutes} min (aankomst ±${arrive}) · ${km(s.skiKm * 1000)} km afdaling · ${km(s.liftKm * 1000)} km lift · ${s.walkM} m te voet</p>
    <p class="hint">${lifts ? 'Liften: ' + lifts : 'Alleen afdalen'}${from.gps ? '' : ' · start: hotel (geen gps-positie)'}</p>
    <div class="btns"><button id="sclose">Sluiten</button></div>`);
}
function sheet(html) { const el = $('#sheet'); el.innerHTML = html; el.hidden = false; const c = $('#sclose'); if (c) c.onclick = () => el.hidden = true; }
function onPick(d) {
  if (d.hut != null) {
    const h = net.huts[+d.hut], f = hutInfo(h);
    const others = Object.entries(f.recs).filter(([id]) => id !== S.me.id);
    sheet(`<h3>${esc(h.n)}</h3><p class="hint">${esc(HUT_STYLE[hutKind(h)][2])} · ${esc(net.sectors[h.s])} · ${h.ele} m${f.avg ? ` · <b>★ ${fmtStars(f.avg)}</b> (${f.n} score${f.n > 1 ? 's' : ''})` : ''}</p>${h.desc ? `<p>${esc(h.desc)}</p>` : ''}
      <label class="chk"><input type="checkbox" id="hvis" ${f.mine.v ? 'checked' : ''}> We zijn hier geweest${!f.mine.v && f.v ? ' (volgens de groep wel)' : ''}</label>
      <div class="stars" role="group" aria-label="Jouw sterren">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-r="${n}" class="${n <= (f.mine.r || 0) ? 'on' : ''}" aria-label="${n} ster${n > 1 ? 'ren' : ''}" aria-pressed="${n === f.mine.r}">★</button>`).join('')}</div>
      <p class="hint">${f.bad ? '<b>Gemiddeld 1–2 sterren: de planner slaat deze hut voortaan over.</b>' : 'Jouw sterren. Bij 1 of 2 sterren slaat de planner deze hut voortaan over.'}${others.length ? '<br>' + others.map(([, x]) => `${esc(x.n || 'iemand')}: ${x.r ? '★' + x.r : ''}${x.v ? ' ✓' : ''}`).join(' · ') : ''}</p>
      <div class="btns"><button class="primary" id="sgo">Ski hierheen</button><button id="sclose">Sluiten</button></div>`);
    $('#sgo').onclick = () => skiTo(h.node, h.n);
    $('#hvis').onchange = e => { setHut(h, { v: e.target.checked ? today() : 0, ...(e.target.checked ? {} : { r: 0 }) }); onPick(d); };
    $('#sheet').querySelectorAll('[data-r]').forEach(b => b.onclick = () => {
      const r = +b.dataset.r; setHut(h, { r: r === f.mine.r ? 0 : r, v: f.mine.v || today() }); onPick(d);   // nogmaals tikken = score weg
    });
  } else if (d.special != null) {
    const x = net.specials[+d.special], near = P.nearestNode(x.lat, x.lon);
    const ok = x.k !== 'sled' && near.dist < 300;
    sheet(`<h3>${esc(x.n)}</h3><p class="hint">${esc(SPECIAL_STYLE[x.k]?.[1] || '')}</p><p>${esc(x.info || '')}</p>
      <div class="btns">${ok ? '<button class="primary" id="sgo">Ski hierheen</button>' : ''}<button id="sclose">Sluiten</button></div>`);
    if (ok) $('#sgo').onclick = () => skiTo(near.node, x.n);
  } else if (d.person) {
    const p = group.people.get(d.person); if (!p) return;
    const tel = !p.me && teamPhone(p.name);
    sheet(`<h3>${esc(p.name)}</h3><p class="hint">${p.me ? 'Dat ben jij' : `${Math.round((Date.now() - p.ts) / 60000)} min geleden`}</p>
      <div class="btns">${p.me ? '' : '<button class="primary" id="sgo">Ski naar ' + esc(p.name) + '</button>'}${tel ? `<a class="call big" href="tel:${esc(tel)}">Bel</a>` : ''}<button id="sclose">Sluiten</button></div>`);
    if (!p.me) $('#sgo').onclick = () => skiTo(P.nearestNode(p.lat, p.lon).node, p.name);
  } else if (d.seg != null) {
    const ei = net.segs[+d.seg][2], e = net.edges[ei], isP = e.k !== 'l';
    sheet(`<h3>${e.r ? refBadge(e.r, e.d) + ' ' : ''}${esc(e.n || (e.k === 'l' ? 'Lift' : 'Piste'))}</h3><p class="hint">${e.k === 'l' ? 'lift' : DIFF[e.d] || ''} · ${km(e.len)} km${isP && S.done.has(ei) ? ' · gedaan ✓' : ''}</p>
      <div class="btns">${isP ? `<button id="stoggle">${S.done.has(ei) ? 'Toch niet gedaan' : 'Markeer als gedaan'}</button>` : ''}<button id="sclose">Sluiten</button></div>`);
    if (isP) $('#stoggle').onclick = () => {
      if (S.done.has(ei)) { S.done.delete(ei); saveDone(); doneChanged(); if (sync.configured) sync.clearDone(S.area).then(() => sync.markDone(S.area, [...S.done].map(keyOf), S.me.name)); }
      else markDone([ei]);   // (geeft de toegevoegde pistes terug)
      onPick(d);
    };
  } else $('#sheet').hidden = true;
}

// ---------- groep ----------
function initGroup() {
  const team = store.get('team', null), isMember = team && S.me.member != null;
  $('#meform').hidden = !!isMember;
  $('#meline').hidden = !isMember;
  if (isMember) $('#meline').innerHTML = `<svg class="sw" viewBox="-12 -12 24 24" aria-hidden="true">${personIcon(S.me.color)}</svg><b>${esc(S.me.name)}</b><span class="hint">· ${esc(team.name)}</span>`;
  $('#mycolor').innerHTML = COLORS.map((c, i) => `<option value="${c}" ${c === S.me.color ? 'selected' : ''}>Kleur ${i + 1}</option>`).join('');
  $('#mycolor').style.boxShadow = `inset 6px 0 0 ${S.me.color}`;
  $('#myname').value = S.me.name;
  $('#myname').oninput = e => { S.me.name = e.target.value.trim(); store.set('me', S.me); };
  $('#mycolor').onchange = e => { S.me.color = e.target.value; e.target.style.boxShadow = `inset 6px 0 0 ${S.me.color}`; store.set('me', S.me); };
  $('#share').onchange = e => {
    if (e.target.checked && !S.me.name) { e.target.checked = false; $('#sharehint').textContent = 'Vul eerst je naam in.'; $('#myname').focus(); return; }
    group.setSharing(e.target.checked); store.set('sharing', e.target.checked);
  };
  renderGroup();
}
function renderGroup() {
  if (!group || !$('#sharehint')) return;
  $('#share').checked = group.sharing;
  const list = group.list();
  let hint;
  if (!group.available) hint = 'Dit toestel of deze weergave geeft geen locatie door. Open de app via de eigen link in Safari of Chrome.';
  else if (group.error) hint = 'Locatie geweigerd of niet beschikbaar: ' + group.error;
  else if (!sync.configured) hint = 'Groepsdelen is nog niet gekoppeld (Firebase): je ziet alleen je eigen positie.';
  else if (sync.error) hint = 'Kan de groep niet bereiken: ' + sync.error;
  else if (group.sharing && group.outside) hint = 'Je bent buiten het skigebied: je positie wordt nu niet gedeeld. Zodra je in Snow Space, Zauchensee of Obertauern bent, delen we automatisch weer.';
  else hint = group.sharing ? `Je deelt je positie met de groep, elke ${INTERVAL / 1000} seconden, zolang de app open is en alleen in het skigebied.` : 'Je deelt je positie niet. De anderen zien je niet op de kaart.';
  $('#sharehint').textContent = hint;
  if (store.get('team', null)) { $('#people').innerHTML = ''; renderTeam(); if (bigMap) bigMap.showPeople(list); renderSosLoc(); return; }   // leden-lijst toont wie waar is
  $('#people').innerHTML = `<div class="card plist"><h2>Wie is waar</h2>${list.length ? list.map(p => `<div class="p"><svg class="sw" viewBox="-12 -12 24 24" aria-hidden="true">${personIcon(p.color)}</svg><div><b>${esc(p.name)}${p.me ? ' (jij)' : ''}</b><small>${p.ago < 1 ? 'net nu' : p.ago + ' min geleden'} · ±${p.acc} m${p.me && !group.sharing ? ' · alleen voor jou zichtbaar' : ''}</small></div>${p.me ? '' : `<button data-ski="${p.id}">Ski naar</button>`}</div>`).join('') : '<p class="hint">Nog niemand deelt een positie.</p>'}</div>`;
  $('#people').querySelectorAll('[data-ski]').forEach(b => b.onclick = () => { const p = group.people.get(b.dataset.ski); skiTo(P.nearestNode(p.lat, p.lon).node, p.name); });
  if (bigMap) bigMap.showPeople(list);
  renderSosLoc();
}

// ---------- Houtemse Ski-Freunde: noodkaart ----------
// In de (openbare) repo staat alleen data/team.enc: versleuteld met het groepswachtwoord (AES-GCM, PBKDF2).
// Na één keer ontgrendelen blijft de lijst op dit toestel bewaard, ook offline.
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function unlockTeam(pw) {
  const enc = await (await fetch('data/team.enc')).json();
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw.trim().toLowerCase()), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b64(enc.salt), iterations: enc.iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(enc.iv) }, key, b64(enc.ct))));
}
let teamChoose = false;
const teamPhone = name => store.get('team', null)?.members.find(m => m.first.toLowerCase() === (name || '').toLowerCase())?.tel;
const fmtTel = t => t.replace(/^\+32(\d{3})(\d{2})(\d{2})(\d{2})$/, '+32 $1 $2 $3 $4');
function renderTeam() {
  const el = $('#team'); if (!el) return;
  const team = store.get('team', null);
  if (!team) {
    el.innerHTML = `<h2>Houtemse Ski-Freunde</h2>
      <p class="hint">Namen, telefoonnummers en bloedgroepen van de groep, voor als er iets gebeurt. De lijst is versleuteld: tik één keer het groepswachtwoord in (staat in jullie WhatsApp-groep).</p>
      <form id="teamform"><label>Groepswachtwoord<input id="teampw" type="password" autocomplete="current-password" autocapitalize="none" spellcheck="false"></label>
      <div class="btns"><button class="primary" id="teamgo">Ontgrendel</button></div><p class="hint" id="teammsg" role="status"></p></form>
      ${sos()}`;
    $('#teamform').onsubmit = async e => {
      e.preventDefault(); $('#teamgo').textContent = 'Bezig…';
      try { store.set('team', await unlockTeam($('#teampw').value)); renderTeam(); initGroup(); }
      catch { $('#teamgo').textContent = 'Ontgrendel'; $('#teammsg').textContent = 'Wachtwoord klopt niet.'; }
    };
    return;
  }
  const mine = S.me.member, choosing = mine == null || teamChoose;
  const live = new Map((group?.list() || []).map(p => [p.name.toLowerCase(), p]));
  el.innerHTML = `<h2>${esc(team.name)}</h2>
    ${choosing ? `<p class="hint"><b>Wie ben jij?</b> Kies jezelf: je krijgt je eigen bierglaskleur en de anderen zien je naam op de kaart.</p>` : ''}
    ${team.photo && choosing ? `<img class="teamphoto" src="${team.photo}" alt="Groepsfoto ${esc(team.name)}">` : ''}
    <div class="members">${team.members.map((m, i) => { const p = live.get(m.first.toLowerCase()), me = i === mine;
      return `<div class="mem${me ? ' me' : ''}">
      <svg class="sw" viewBox="-12 -12 24 24" aria-hidden="true">${personIcon(COLORS[i % COLORS.length])}</svg>
      <div><b>${esc(m.first)} ${esc(m.last)}${me ? ' (jij)' : ''}</b><small>${rooms['m' + i] ? `kamer ${esc(rooms['m' + i])} · ` : ''}${p ? (p.ago < 1 ? 'positie: net nu' : `positie: ${p.ago} min geleden`) : 'deelt geen positie'}${m.blood ? ` · bloedgroep ${esc(m.blood)}` : ''}</small></div>
      ${choosing ? `<button data-me="${i}">${me ? 'Ik ✓' : 'Dit ben ik'}</button>` : `${p && !me ? `<button data-ski="${esc(p.id)}">Ski naar</button>` : ''}${me ? '' : `<a class="call" href="tel:${esc(m.tel)}" aria-label="Bel ${esc(m.first)} (${esc(fmtTel(m.tel))})">Bel</a>`}`}
    </div>`; }).join('')}</div>
    ${choosing ? '' : sos()}
    <div class="btns">${choosing ? (mine != null ? '<button id="teamdone">Klaar</button>' : '') : '<button id="teamwho">Ik ben iemand anders</button>'}<button id="teamlock">Verbergen op dit toestel</button></div>`;
  el.querySelectorAll('[data-me]').forEach(b => b.onclick = () => {
    const i = +b.dataset.me; teamChoose = false;
    Object.assign(S.me, { member: i, name: team.members[i].first, color: COLORS[i % COLORS.length] }); store.set('me', S.me); forKey = null;
    $('#myname').value = S.me.name; initGroup(); renderTeam();
  });
  el.querySelectorAll('[data-ski]').forEach(b => b.onclick = () => { const p = group.people.get(b.dataset.ski); if (p) skiTo(P.nearestNode(p.lat, p.lon).node, p.name); });
  if ($('#teamwho')) $('#teamwho').onclick = () => { teamChoose = true; renderTeam(); };
  if ($('#teamdone')) $('#teamdone').onclick = () => { teamChoose = false; renderTeam(); };
  $('#teamlock').onclick = () => { store.set('team', null); renderTeam(); renderGroup(); };
}
const sos = () => `<div class="sos"><a href="tel:112" class="sosb">112<small>noodnummer</small></a><a href="tel:140" class="sosb">140<small>bergredding (AT)</small></a></div>`;

// ---------- Dorst!: samen een rondje bestellen ----------
// [id, naam zoals je het bestelt (Oostenrijks), uitleg]
const DRINKS = [
  ['Bier', [['bierG', 'Bier groß', 'Krügerl, 0,5 l'], ['bierK', 'Bier klein', 'Seidl, 0,3 l'], ['radG', 'Radler groß', '0,5 l, bier met limonade'], ['radK', 'Radler klein', '0,3 l'],
            ['weisG', 'Weißbier groß', '0,5 l'], ['weisK', 'Weißbier klein', '0,3 l'], ['alkfrei', 'Alkoholfreies Bier', '0,5 l']]],
  ['Schnaps & shots', [['willy', 'Williams', 'perenschnaps'], ['schnaps', 'Obstler', 'fruitschnaps'], ['zirbe', 'Zirbe', 'dennenappelschnaps'], ['marille', 'Marille', 'abrikozenschnaps'],
            ['jager', 'Jägermeister', 'shot'], ['vodkarb', 'Vodka Red Bull', '']]],
  ['Warm', [['jagatee', 'Jagatee', 'thee met rum en schnaps'], ['bombardino', 'Bombardino', 'eierlikeur, rum, slagroom'], ['gluh', 'Glühwein', ''], ['punsch', 'Kinderpunsch', 'zonder alcohol'],
            ['kaffee', 'Kaffee', 'Verlängerter'], ['cappu', 'Cappuccino', ''], ['espresso', 'Espresso', ''], ['latte', 'Latte macchiato', ''], ['kakao', 'Heiße Schokolade', 'chocomelk'], ['kakaorum', 'Heiße Schokolade mit Rum', 'chocomelk met rum'], ['tee', 'Tee', '']]],
  ['Frisdrank & water', [['cola', 'Cola', ''], ['colaZ', 'Cola Zero', ''], ['sprite', 'Sprite', ''], ['fanta', 'Fanta', ''], ['almdudler', 'Almdudler', 'Oostenrijkse kruidenlimonade'],
            ['apfelg', 'Apfelsaft gespritzt', 'appelsap met bruiswater'], ['icetea', 'Eistee', ''], ['redbull', 'Red Bull', ''], ['wasserP', 'Mineral prickelnd', 'bruiswater'], ['wasserS', 'Wasser still', '']]],
  ['Wijn & cocktails', [['weiss', 'Achterl Weiß', 'glas witte wijn'], ['rot', 'Achterl Rot', 'glas rode wijn'], ['spritzer', 'Weißer Spritzer', 'witte wijn met bruiswater'], ['hugo', 'Hugo', 'vlierbloesem, prosecco'],
            ['aperol', 'Aperol Spritz', ''], ['prosecco', 'Prosecco', '']]],
];
const DRINK = Object.fromEntries(DRINKS.flatMap(([, l]) => l.map(d => [d[0], d])));
// zelf ingevulde drankjes: sleutel 'x_' + naam (veilig gemaakt voor Firebase, waar . # $ / [ ] niet mogen)
const xKey = name => 'x_' + encodeURIComponent(name).replace(/\./g, '%2E').replace(/[#$\[\]]/g, '');
const xName = id => { try { return decodeURIComponent(id.slice(2)); } catch { return id.slice(2); } };
const dname = id => DRINK[id]?.[1] ?? (id.startsWith('x_') ? xName(id) : null);
let myCustom = store.get('customDrinks', []);   // eerder zelf ingevulde drankjes (blijven staan na een nieuwe ronde)
// Eén persoon kan voor iedereen invullen. Sleutel per persoon: 'm3' = lid 3 van de ledenlijst, anders een toestel-id of 'g…' (gast).
let orders = store.get('orders', {});  // { sleutel: { n, c, items: { drank: aantal } } }
const meKey = () => S.me.member != null ? 'm' + S.me.member : S.me.id;
let forKey = null;
let guests = [];                       // extra namen (zonder app), tot ze iets bestellen                     // voor wie vul ik nu in (standaard: mezelf)
function orderPeople() {
  const team = store.get('team', null), list = [];
  if (team) team.members.forEach((m, i) => list.push({ key: 'm' + i, n: m.first, c: COLORS[i % COLORS.length] }));
  else list.push({ key: meKey(), n: S.me.name || 'Ik', c: S.me.color });
  for (const [key, o] of Object.entries(orders)) if (!list.some(p => p.key === key)) list.push({ key, n: o.n, c: o.c });
  for (const g of guests) if (!list.some(p => p.key === g.key)) list.push(g);
  return list;
}
function changeOrder(key, id, delta) {
  const p = orderPeople().find(x => x.key === key) || { n: S.me.name || 'Ik', c: S.me.color };
  const o = orders[key] ??= { n: p.n, c: p.c, items: {} };
  const n = Math.max(0, (o.items[id] || 0) + delta);
  if (n) o.items[id] = n; else delete o.items[id];
  o.ts = Date.now(); o.by = S.me.name || '';
  if (!Object.keys(o.items).length) delete orders[key];
  store.set('orders', orders);
  sync.setOrder(key, orders[key] || null).catch(() => {});
  renderDrinks();
}
function initDrinks() {
  if (sync.configured) sync.onOrders(v => {
    orders = v; store.set('orders', orders);
    if (!$('#v-drink').hidden) renderDrinks();
  });
}
const whoIcons = list => `<span class="who">${list.map(p => `<i title="${esc(p.n)}"><svg viewBox="-12 -12 24 24" aria-hidden="true">${personIcon(p.c || '#888')}</svg>${p.k > 1 ? `<em>${p.k}</em>` : ''}</i>`).join('')}</span>`;
function renderDrinks() {
  const box = $('#orderbox'); if (!box) return;
  const people = orderPeople();
  if (!forKey || !people.some(p => p.key === forKey)) forKey = people.some(p => p.key === meKey()) ? meKey() : people[0].key;
  const cur = people.find(p => p.key === forKey), curItems = orders[forKey]?.items || {};
  // totaal per drank (voor de ober) en wie wat wil
  const tot = {}, who = {};
  for (const [key, o] of Object.entries(orders)) for (const [id, n] of Object.entries(o.items || {})) {
    if (!dname(id) || !n) continue;
    tot[id] = (tot[id] || 0) + n; (who[id] ??= []).push({ ...o, k: n, key });
  }
  const customIds = [...new Set([...myCustom.map(xKey), ...Object.keys(tot).filter(id => id.startsWith('x_'))])];
  const ids = [...DRINKS.flatMap(([, l]) => l.map(d => d[0])), ...customIds].filter(id => tot[id]);
  const count = ids.reduce((a, id) => a + tot[id], 0), nPeople = Object.keys(orders).length;
  const cnt = key => Object.values(orders[key]?.items || {}).reduce((a, b) => a + b, 0);
  box.innerHTML = `<h2>Dorst! 🍻</h2>
    ${count ? `<p class="hint">${count} drankje${count > 1 ? 's' : ''} voor ${nPeople} ${nPeople > 1 ? 'personen' : 'persoon'}. Lees voor aan de ober:</p>
      <ol class="olist">${ids.map(id => `<li><b>${tot[id]}×</b> ${esc(dname(id))}${whoIcons(who[id])}</li>`).join('')}</ol>
      <p class="hint">${Object.values(orders).map(o => `<b>${esc(o.n)}</b>: ${Object.entries(o.items || {}).filter(([id]) => dname(id)).map(([id, n]) => (n > 1 ? n + '× ' : '') + esc(dname(id))).join(', ')}`).join('<br>')}</p>
      <div class="btns"><button id="newround">Geleverd: nieuwe ronde</button></div>`
    : `<p class="hint">Nog niets gekozen. Kies hieronder voor wie je invult en tik op <b>+</b> (meer dan één mag). Eén gsm kan zo de hele ronde invullen.</p>`}
    ${store.get('team', null) && S.me.member == null ? '<p class="warn">Je hebt nog niet gekozen wie je bent. Ga naar <a href="#group">Groep</a> en tik bij je naam op <b>Dit ben ik</b>: dan komen je drankjes automatisch op jouw naam.</p>' : ''}
    ${sync.configured ? '' : '<p class="hint">Nog niet gekoppeld (Firebase): de bestelling staat alleen op deze gsm.</p>'}`;
  // iedereen tegelijk zichtbaar: raster van 4 breed (8 leden = 2 rijen), geen scrollen
  $('#drinklist').innerHTML = `<div class="forbar card"><div class="forhead"><span class="flabel">Invullen voor</span><button type="button" class="link" id="addguest">+ iemand</button></div><div class="forlist">${people.map(p => `<button type="button" class="forp${p.key === forKey ? ' on' : ''}${p.key === meKey() ? ' me' : ''}" data-for="${esc(p.key)}" aria-pressed="${p.key === forKey}" aria-label="${esc(p.n)}${p.key === meKey() ? ' (jij)' : ''}"><svg viewBox="-12 -12 24 24" aria-hidden="true">${personIcon(p.c || '#888')}</svg><span>${p.key === meKey() ? 'Ik' : esc(p.n)}</span>${cnt(p.key) ? `<em>${cnt(p.key)}</em>` : ''}</button>`).join('')}</div></div>` +
    `<div class="card"><h2>Zelf invullen</h2><form class="ownform" id="ownform"><input id="owndrink" maxlength="40" placeholder="bv. Chocomelk met slagroom" autocomplete="off" enterkeyhint="done"><button type="submit" class="primary">Voeg toe</button></form>
      ${customIds.length ? customIds.map(id => { const name = xName(id), n = curItems[id] || 0, others = (who[id] || []).filter(p => p.key !== forKey);
        return `<div class="drink${n ? ' on' : ''}"><div><b>${esc(name)}</b><small>zelf ingevuld${others.length ? whoIcons(others) : ''}</small></div>
        <div class="qty">${n ? `<button data-d="${esc(id)}" data-x="-1" aria-label="${esc(name)} minder voor ${esc(cur.n)}">−</button><output>${n}</output>` : ''}<button data-d="${esc(id)}" data-x="1" class="plus" aria-label="${esc(name)} erbij voor ${esc(cur.n)}">+</button></div></div>`; }).join('')
      : '<p class="hint">Staat je drankje er niet tussen? Typ het hier. Het komt bij de persoon die bovenaan gekozen is.</p>'}</div>` +
    DRINKS.map(([cat, list]) => `<div class="card"><h2>${esc(cat)}</h2>${list.map(([id, name, sub]) => {
    const n = curItems[id] || 0, others = (who[id] || []).filter(p => p.key !== forKey);
    return `<div class="drink${n ? ' on' : ''}"><div><b>${esc(name)}</b><small>${esc(sub)}${others.length ? whoIcons(others) : ''}</small></div>
      <div class="qty">${n ? `<button data-d="${id}" data-x="-1" aria-label="${esc(name)} minder voor ${esc(cur.n)}">−</button><output>${n}</output>` : ''}<button data-d="${id}" data-x="1" class="plus" aria-label="${esc(name)} erbij voor ${esc(cur.n)}">+</button></div></div>`;
  }).join('')}</div>`).join('');
  $('#drinklist').querySelectorAll('[data-d]').forEach(b => b.onclick = () => changeOrder(forKey, b.dataset.d, +b.dataset.x));
  $('#drinklist').querySelectorAll('[data-for]').forEach(b => b.onclick = () => { forKey = b.dataset.for; renderDrinks(); });
  $('#ownform').onsubmit = e => {
    e.preventDefault();
    const name = $('#owndrink').value.trim().replace(/\s+/g, ' ').slice(0, 40); if (!name) return;
    const known = Object.values(DRINK).find(d => d[1].toLowerCase() === name.toLowerCase());
    if (!known && !myCustom.some(x => x.toLowerCase() === name.toLowerCase())) { myCustom = [name, ...myCustom].slice(0, 12); store.set('customDrinks', myCustom); }
    changeOrder(forKey, known ? known[0] : xKey(name), 1);
    toast(`${name} voor ${cur.n}`);
  };
  $('#addguest').onclick = () => {
    const n = (prompt('Naam?') || '').trim().slice(0, 16); if (!n) return;
    const key = 'g' + Date.now().toString(36);
    guests.push({ key, n, c: COLORS[orderPeople().length % COLORS.length] }); forKey = key; renderDrinks();
  };
  const nr = $('#newround');
  if (nr) nr.onclick = () => {
    if (!nr.dataset.sure) { nr.dataset.sure = 1; nr.textContent = 'Zeker? Wist de bestelling van iedereen'; return; }
    orders = {}; store.set('orders', {}); sync.clearOrders().catch(() => {}); renderDrinks(); toast('Proost! 🍻 Nieuwe ronde');
  };
}

// ---------- weer (Open-Meteo) ----------
let wx = null, wxErr = null;
function wxPoints() {
  let top = 0; net.nodes.forEach((n, i) => { if (n[2] > net.nodes[top][2]) top = i; });
  const b = net.nodes[net.base.node];
  return [{ lat: b[0], lon: b[1], ele: b[2] }, { lat: net.nodes[top][0], lon: net.nodes[top][1], ele: net.nodes[top][2] }];
}
async function loadWeather(force = false) {
  const key = 'wx.' + S.area, c = store.get(key, null);
  wx = c; renderWeather();
  if (!force && c && Date.now() - c.ts < 3600e3) return;
  try { wx = { ts: Date.now(), area: S.area, data: await fetchWeather(wxPoints()) }; store.set(key, wx); wxErr = null; }
  catch (e) { wxErr = navigator.onLine === false ? 'offline' : e.message; }
  renderWeather();
}
const wxToday = () => { try { return wx ? daySummary(wx.data, today()) : null; } catch { return null; } };
const wxGrey = () => !!wxToday()?.overcast;
const wxLow = () => { const s = wxToday(); return !!(s && store.get('wxplan', true) && (s.windy || s.foggy)); };
const deg = t => (t > 0 ? '+' : '') + t + '°';
function renderWeather() {
  const el = $('#wx'); if (!el) return;
  if (!wx) { el.innerHTML = `<h2>Weer</h2><p class="hint">${wxErr ? 'Weerbericht niet beschikbaar (' + esc(wxErr) + ').' : 'Weerbericht laden…'}</p>`; return; }
  const s = wxToday(), all = (() => { try { return days(wx.data); } catch { return []; } })();
  const [ic, lbl] = wxLabel(s?.code), topEle = Math.round(wxPoints()[1].ele);
  const dn = d => new Date(d + 'T12:00').toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric' });
  el.innerHTML = `<h2>Weer${s ? ' vandaag' : ''} <small class="hint">${esc(net.name || 'Snow Space Salzburg')}</small></h2>
    ${s ? `<div class="wxnow"><span class="wxi" aria-hidden="true">${ic}</span><div><b>${esc(lbl)}</b><small>top ${topEle} m: ${deg(s.top.tMin)} tot ${deg(s.top.tMax)} · dal: ${deg(s.dal.tMin)} tot ${deg(s.dal.tMax)}</small></div></div>
      <div class="wxgrid">
        <div><b>${s.top.wind} km/u</b><span>wind boven (rukwind ${s.top.gust})</span></div>
        <div><b>${s.top.visMin >= 10000 ? '> 10 km' : s.top.visMin >= 1000 ? Math.round(s.top.visMin / 1000) + ' km' : s.top.visMin + ' m'}</b><span>minste zicht boven</span></div>
        <div><b>${String(s.fresh).replace('.', ',')} cm</b><span>verse sneeuw (24 u)</span></div>
        <div><b>${String(s.sun).replace('.', ',')} u</b><span>zon</span></div>
      </div>
      ${s.windy ? `<p class="warn">Harde wind boven (rukwinden ${s.top.gust} km/u): hoge liften kunnen dicht zijn.</p>` : ''}
      ${s.foggy ? `<p class="warn">Mist boven: ${s.foggyHours} uur minder dan 1 km zicht.</p>` : ''}
      ${s.overcast ? `<p class="hint">Grijze dag (gem. ${s.cloud} % bewolking): zon opzoeken heeft weinig zin, de planner kijkt vandaag niet naar de zon.</p>` : `<p class="hint">Gem. ${s.cloud} % bewolking. Welke flanken in de zon liggen: zie hieronder.</p>`}
      ${(s.windy || s.foggy) ? `<label class="chk"><input type="checkbox" id="wxplan" ${store.get('wxplan', true) ? 'checked' : ''}> Planner houdt de route lager (onder ±${P.highEle} m)</label>` : ''}`
    : `<p class="hint">Nog geen voorspelling voor vandaag. Open-Meteo voorspelt 16 dagen vooruit${S.area === 'main' ? ' (voor 23 januari dus vanaf ±7 januari)' : ''}.</p>`}
    <div class="wxdays">${all.slice(0, 16).map(d => { const [i] = wxLabel(d.code); return `<div class="${d.date === today() ? 'on' : ''}${d.windy || d.foggy ? ' bad' : ''}"><small>${esc(dn(d.date))}</small><span aria-hidden="true">${i}</span><b>${deg(d.top.tMax)}</b><small>${d.snow >= 1 ? '❄ ' + Math.round(d.snow) + ' cm' : d.top.gust >= 60 ? '💨 ' + d.top.gust : '&nbsp;'}</small></div>`; }).join('')}</div>
    <p class="hint">Temperatuur = top, middag. Bron: Open-Meteo · bijgewerkt ${new Date(wx.ts).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' })}${wxErr ? ' (offline)' : ''}.</p>`;
  const cb = $('#wxplan'); if (cb) cb.onchange = () => store.set('wxplan', cb.checked);
  renderSun();
}

// ---------- zon en schaduw (Weer-tab) ----------
let sunK = null, sunMap = null, sunMapArea = null;
const slotTime = (j, k) => toSec(j.t0) + k * j.step * 60;
function renderSun() {
  const el = $('#suncard'); if (!el) return;
  sunData().then(J => {
    const masks = cache[S.area]?.sun;
    if (!J || !masks) { el.innerHTML = '<h2>Zon &amp; schaduw</h2><p class="hint">Niet beschikbaar.</p>'; return; }
    if (sunK == null) {   // nu, of 11:00 buiten de skiuren
      const d = new Date(), t = d.getHours() * 3600 + d.getMinutes() * 60;
      sunK = t >= slotTime(J, 0) && t <= slotTime(J, J.n - 1) ? Math.round((t - slotTime(J, 0)) / (J.step * 60)) : Math.round((11 * 3600 - slotTime(J, 0)) / (J.step * 60));
    }
    // per sector: deel van de pistemeters in de zon, ochtend / middag / namiddag
    const parts = [['ochtend', '9–11 u', 9, 11], ['middag', '11–14 u', 11, 14], ['namiddag', '14–16 u', 14, 16]];
    const ks = (a, b) => [...Array(J.n).keys()].filter(k => { const t = slotTime(J, k) / 3600; return t >= a && t <= b; });
    const per = net.sectors.map(() => ({ L: 0, p: parts.map(() => 0) }));
    const pk = parts.map(([, , a, b]) => ks(a, b));
    net.segs.forEach((sg, i) => {
      const e = net.edges[sg[2]]; if (!(e.k === 'p' || e.k === 'r') || e.s == null) return;
      const q = per[e.s]; q.L += sg[3];
      pk.forEach((list, pi) => { q.p[pi] += sg[3] * list.filter(k => (masks[i] >> k) & 1).length / list.length; });
    });
    const pct = (q, pi) => q.L ? Math.round(q.p[pi] / q.L * 100) : 0;
    const best = parts.map((_, pi) => per.map((q, si) => [si, pct(q, pi), q.L]).filter(x => x[2] > 3000).sort((a, b) => b[1] - a[1])[0]);
    const cell = v => `<td style="--s:${v / 100}"><span>${v}%</span></td>`;
    const tLbl = k => fromSec(slotTime(J, k));
    const share = k => { let a = 0, b = 0; net.segs.forEach((sg, i) => { const e = net.edges[sg[2]]; if (e.k === 'p' || e.k === 'r') { b += sg[3]; if ((masks[i] >> k) & 1) a += sg[3]; } }); return Math.round(a / Math.max(b, 1) * 100); };
    const isToday = wx && (() => { try { return daySummary(wx.data, today()); } catch { return null; } })();
    const cloudTxt = k => {
      if (!isToday) return '';
      const c = cloudAt(wx.data, today(), Math.round(slotTime(J, k) / 3600));
      if (c == null) return '';
      return ` · voorspeld ${c} % bewolking: ${c < 35 ? '<b>zon</b>' : c < 75 ? '<b>wisselend</b>' : '<b>grijs</b>, dan is alles “schaduw”'}`;
    };
    el.innerHTML = `<h2>Zon &amp; schaduw <small class="hint">welke flanken liggen in de zon</small></h2>
      <div class="sunbar"><b id="suntime">${tLbl(sunK)}</b><input type="range" id="sunk" min="0" max="${J.n - 1}" step="1" value="${sunK}" aria-label="Uur"><button type="button" id="sunnow" class="link">nu</button></div>
      <p class="hint" id="sunline">${share(sunK)} % van de pistes in de zon${cloudTxt(sunK)}</p>
      <div class="mini sunmini"><svg id="sunmap" role="img" aria-label="Zon en schaduw op de pistes"></svg></div>
      <p class="hint legendline"><span class="lgi"><i class="sw sun"></i>zon</span><span class="lgi"><i class="sw shade"></i>schaduw</span> · sleep de schuif om het uur te kiezen</p>
      <table class="suntab"><thead><tr><th></th>${parts.map(([n, h]) => `<th>${n}<small>${h}</small></th>`).join('')}</tr></thead>
        <tbody>${per.map((q, si) => q.L > 1500 ? `<tr><th>${esc(net.sectors[si])}</th>${parts.map((_, pi) => cell(pct(q, pi))).join('')}</tr>` : '').join('')}</tbody></table>
      ${net.sectors.length > 1 && best.every(Boolean) ? `<p class="hint">Zonnigst: ${best.every(x => x[0] === best[0][0]) ? `de hele dag <b>${esc(net.sectors[best[0][0]])}</b>` : parts.map(([n], pi) => `${n} <b>${esc(net.sectors[best[pi][0]])}</b>`).join(' · ')}.</p>` : ''}
      <p class="hint">Berekend voor eind januari uit de stand van de zon en het reliëf (ook schaduw van bergen ertegenover). Wolken komen uit het weerbericht. Met <b>Zon opzoeken</b> in de planner kiest de route deze zonnige flanken.</p>`;
    if (!sunMap || sunMapArea !== S.area || !document.body.contains(sunMap.svg) || sunMap.svg !== $('#sunmap')) { sunMap = new SkiMap($('#sunmap'), net, {}); sunMapArea = S.area; }
    sunMap.setLayer('refs', false);
    sunMap.showSun(masks, sunK);
    const r = $('#sunk');
    const upd = () => { sunK = +r.value; $('#suntime').textContent = tLbl(sunK); $('#sunline').innerHTML = `${share(sunK)} % van de pistes in de zon${cloudTxt(sunK)}`; sunMap.showSun(masks, sunK); };
    r.oninput = upd;
    $('#sunnow').onclick = () => { const d = new Date(), t = d.getHours() * 3600 + d.getMinutes() * 60; r.value = Math.max(0, Math.min(J.n - 1, Math.round((t - slotTime(J, 0)) / (J.step * 60)))); upd(); };
  });
}

// ---------- statistieken (gps-spoor van deze gsm) ----------
const trackers = {};
let statDays = store.get('stats', {});     // { datum: dag (zie stats.js) } van mij
// alleen echte skidagen: geen dagen vóór de reis (testen thuis) en geen lege dagen
const STATS_FROM = '2027-01-20';
for (const d of Object.keys(statDays)) { const x = summary(statDays[d], null); if (d < STATS_FROM || (!x.skiKm && !x.runs && !x.downM)) delete statDays[d]; }
store.set('stats', statDays);
let watchDays = store.get('watch', {});    // { datum: { skiKm, downM, maxKmh, runs } } manueel van het horloge
let statSaveT = 0, statDay = null;
const recOn = () => store.get('rec', true);
function recordFix(rec) {
  if (!recOn() || !inSkiArea(rec.lat, rec.lon)) return;      // stats alleen in het skigebied, niet thuis of onderweg
  const d = today(); if (d < STATS_FROM) return;
  const tr = trackers[S.area] ??= new Tracker(net);
  const day = statDays[d] || emptyDay();
  if (!tr.add({ lat: rec.lat, lon: rec.lon, acc: rec.acc, t: rec.t ?? rec.ts, speed: rec.speed, alt: rec.alt }, day)) return;
  statDays[d] = day;
  const now = Date.now();
  if (now - statSaveT > 20e3) { statSaveT = now; store.set('stats', statDays); checkBadges(); if (!$('#v-done').hidden) renderStats(); }
}
const mySum = d => summary(statDays[d] || emptyDay(), watchDays[d]);
function initStats() {
  navigator.permissions?.query({ name: 'geolocation' }).then(r => { if (r.state === 'granted' && recOn()) group.need('rec', true); }).catch(() => {});
}
const hm = m => m == null ? '–' : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
const n1 = x => String(Math.round(x * 10) / 10).replace('.', ',');
function renderStats() {
  const el = $('#mystats'); if (!el) return;
  const dates = [...new Set([...Object.keys(statDays), ...Object.keys(watchDays)])].sort();
  if (!statDay || !dates.includes(statDay)) statDay = dates.includes(today()) ? today() : dates.at(-1) || today();
  const s = mySum(statDay), dn = d => new Date(d + 'T12:00').toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'short' });
  const week = dates.map(mySum).reduce((a, x) => ({ skiKm: a.skiKm + x.skiKm, downM: a.downM + x.downM, runs: a.runs + x.runs, maxKmh: Math.max(a.maxKmh, x.maxKmh), skiMin: a.skiMin + x.skiMin }), { skiKm: 0, downM: 0, runs: 0, maxKmh: 0, skiMin: 0 });
  const w = watchDays[statDay] || {};
  el.innerHTML = `<div class="card"><h2>Mijn skidag</h2>
    ${!dates.length ? `<p class="hint">Nog geen skidagen. Je stats verschijnen vanaf je eerste skidag in het skigebied (vanaf 23 januari). Thuis of onderweg wordt niets opgenomen.</p>` : `
    ${dates.length > 1 ? `<div class="daychips">${dates.map(d => `<button type="button" data-day="${d}" class="${d === statDay ? 'on' : ''}">${esc(dn(d))}</button>`).join('')}</div>` : `<p class="hint">${esc(dn(statDay))}</p>`}
    <div class="stats st6">
      <div><b>${n1(s.skiKm)} km</b><span>afdaling${s.watch && w.skiKm != null ? ' ⌚' : ''}</span></div>
      <div><b>${s.downM.toLocaleString('nl-BE')} m</b><span>hoogtemeters ↓${s.watch && w.downM != null ? ' ⌚' : ''}</span></div>
      <div><b>${s.runs}</b><span>afdalingen${s.watch && w.runs != null ? ' ⌚' : ''}</span></div>
      <div><b>${n1(s.maxKmh)} km/u</b><span>topsnelheid${s.watch && w.maxKmh != null ? ' ⌚' : ''}</span></div>
      <div><b>${n1(s.avgKmh)} km/u</b><span>gemiddeld op de piste</span></div>
      <div><b>${n1(s.liftKm)} km</b><span>met de lift</span></div>
    </div>
    <p class="hint">Tijd: ${hm(s.skiMin)} skiën · ${hm(s.liftMin)} lift · ${hm(s.pauseMin)} pauze en wachten${s.firstLift != null ? ` · eerste lift ${hm(s.firstLift)}` : ''}</p>`}
    ${s.best ? `<p>Snelste afdaling: <b>${esc(s.best.name)}</b>, ${n1(s.best.kmh)} km/u gemiddeld (${n1(s.best.km)} km, ${s.best.down} hm)</p>` : ''}
    ${dates.length > 1 ? `<p class="hint"><b>Hele week:</b> ${n1(week.skiKm)} km · ${week.downM.toLocaleString('nl-BE')} hm · ${week.runs} afdalingen · top ${n1(week.maxKmh)} km/u</p>` : ''}
    <label class="switch"><input type="checkbox" id="recsw" role="switch" ${recOn() && group.users.has('rec') ? 'checked' : ''}><span>Mijn skidag opnemen (gps)</span></label>
    <p class="hint">Werkt alleen zolang de app open is. Mis je stukken (gsm op slot), vul dan de cijfers van je horloge in.</p>
    <details class="more"><summary>Cijfers van mijn horloge</summary>
      <div class="row">
        <label>Afdaling<input id="w-skiKm" type="number" inputmode="decimal" step="0.1" value="${w.skiKm ?? ''}"><em>km</em></label>
        <label>Hoogtemeters<input id="w-downM" type="number" inputmode="numeric" value="${w.downM ?? ''}"><em>m</em></label>
      </div><div class="row">
        <label>Topsnelheid<input id="w-maxKmh" type="number" inputmode="decimal" step="0.1" value="${w.maxKmh ?? ''}"><em>km/u</em></label>
        <label>Afdalingen<input id="w-runs" type="number" inputmode="numeric" value="${w.runs ?? ''}"></label>
      </div>
      <div class="btns"><button id="wsave" class="primary">Bewaar voor ${esc(dn(statDay))}</button>${Object.keys(w).length ? '<button id="wclear">Wis</button>' : ''}</div>
    </details></div>`;
  el.querySelectorAll('[data-day]').forEach(b => b.onclick = () => { statDay = b.dataset.day; renderStats(); });
  $('#recsw').onchange = e => { store.set('rec', e.target.checked); group.need('rec', e.target.checked); renderStats(); };
  $('#wsave').onclick = () => {
    const v = {}; for (const k of ['skiKm', 'downM', 'maxKmh', 'runs']) { const x = parseFloat($('#w-' + k).value); if (isFinite(x)) v[k] = x; }
    if (Object.keys(v).length) watchDays[statDay] = v; else delete watchDays[statDay];
    store.set('watch', watchDays); checkBadges(); renderStats(); toast('Horlogecijfers bewaard');
  };
  if ($('#wclear')) $('#wclear').onclick = () => { delete watchDays[statDay]; store.set('watch', watchDays); renderStats(); };
  renderBadges();
}

// ---------- badges ----------
function doneFor(id) {
  const c = cache[id]; if (!c) return new Set();
  if (id === S.area) return S.done;
  const m = new Map(c.net.edges.map((e, i) => [String(e.o ?? 'i' + i), i]));
  return new Set(store.get(doneKey(id), []).map(k => typeof k === 'number' ? k : m.get(String(k))).filter(i => i != null));
}
const allHuts = () => Object.values(cache).flatMap(c => c.net.huts);
const myVisits = () => Object.entries(hutMine).filter(([, r]) => r.v);
const daySums = () => [...new Set([...Object.keys(statDays), ...Object.keys(watchDays)])].map(mySum);
const BADGES = [
  ['hm', '🏁', 'Hermann Maier', 'De Hermann Maier Weltcupstrecke geskied', () => { const n = cache.main?.net; return [n && [...doneFor('main')].some(i => /hermann maier/i.test(n.edges[i].n || '')) ? 1 : 0, 1]; }],
  ['black', '⚫', 'Zwart gezien', 'Alle zwarte pistes van Snow Space Salzburg', () => {
    const n = cache.main?.net; if (!n) return [0, 1];
    const bl = n.edges.map((e, i) => (e.k === 'p' || e.k === 'r') && e.d === 'advanced' && e.len >= 200 ? i : -1).filter(i => i >= 0), d = doneFor('main');
    return [bl.filter(i => d.has(i)).length, bl.length || 1]; }],
  ['half', '🗺️', 'Halve Snow Space', 'De helft van alle pistekilometers', () => {
    const n = cache.main?.net; if (!n) return [0, 1]; const d = doneFor('main'); let t = 0, k = 0;
    n.edges.forEach((e, i) => { if (e.k === 'p' || e.k === 'r') { t += e.len; if (d.has(i)) k += e.len; } });
    return [Math.round(k / 1000), Math.round(t / 2000)]; }],
  ['sectors', '🧭', 'Overal geweest', 'In elke sector minstens 1 km piste', () => {
    const n = cache.main?.net; if (!n) return [0, 1]; const d = doneFor('main'), per = n.sectors.map(() => 0);
    n.edges.forEach((e, i) => { if (d.has(i) && e.s != null) per[e.s] += e.len; });
    return [per.filter(x => x >= 1000).length, n.sectors.length]; }],
  ['trip', '🚌', 'Uitstapper', 'Een dag in Zauchensee of Obertauern', () => [store.get('done.zauchensee', []).length || store.get('done.obertauern', []).length ? 1 : 0, 1]],
  ['huts10', '👑', 'Huttenkoning', '10 verschillende hutten bezocht', () => [myVisits().length, 10]],
  ['crawl8', '🍻', 'Huttentocht-held', '8 hutten op één dag', () => { const per = {}; myVisits().forEach(([, r]) => per[r.v] = (per[r.v] || 0) + 1); return [Math.max(0, ...Object.values(per)), 8]; }],
  ['apres3', '🎉', 'Après-pro', '3 verschillende après-skibars', () => { const ap = new Set(allHuts().filter(h => h.apres).map(hutKey)); return [myVisits().filter(([k]) => ap.has(k)).length, 3]; }],
  ['rate10', '⭐', 'Recensent', '10 hutten sterren gegeven', () => [Object.values(hutMine).filter(r => r.r).length, 10]],
  ['early', '🐓', 'Vroege vogel', 'Eerste lift vóór 9:05', () => [Object.values(statDays).some(d => d.firstLift != null && d.firstLift <= 9 * 60 + 5) ? 1 : 0, 1]],
  ['speed80', '💨', 'Speedy', '80 km/u gehaald', () => [Math.round(Math.max(0, ...daySums().map(s => s.maxKmh))), 80]],
  ['speed100', '🚀', 'Raket', '100 km/u gehaald', () => [Math.round(Math.max(0, ...daySums().map(s => s.maxKmh))), 100]],
  ['mara', '🏃', 'Marathon', '42 km afdaling op één dag', () => [Math.round(Math.max(0, ...daySums().map(s => s.skiKm))), 42]],
  ['hm5k', '⛰️', 'Hoogtemetervreter', '5 000 hoogtemeters op één dag', () => [Math.round(Math.max(0, ...daySums().map(s => s.downM))), 5000]],
  ['hm20k', '🏔️', 'Bergvreter', '20 000 hoogtemeters in de week', () => [Math.round(daySums().reduce((a, s) => a + s.downM, 0)), 20000]],
];
function checkBadges() {
  if (!cache.main) return;
  const got = store.get('badges', {}); let fresh = null;
  for (const [id, , name, , f] of BADGES) { let r; try { r = f(); } catch { continue; } if (r[0] >= r[1] && !got[id]) { got[id] = today(); fresh = name; } }
  if (fresh) { store.set('badges', got); toast('🏅 Nieuwe badge: ' + fresh); if (!$('#v-done').hidden) renderBadges(); }
}
function renderBadges() {
  const el = $('#badges'); if (!el) return;
  const got = store.get('badges', {});
  const rows = BADGES.map(([id, ic, name, desc, f]) => { let r; try { r = f(); } catch { r = [0, 1]; } return { id, ic, name, desc, cur: Math.min(r[0], r[1]), goal: r[1], ok: !!got[id] || r[0] >= r[1] }; });
  el.innerHTML = `<div class="card"><h2>Badges <small class="hint">${rows.filter(r => r.ok).length} van ${rows.length}</small></h2><div class="badges">${rows.map(r => `<div class="badge${r.ok ? ' ok' : ''}"><span class="bi" aria-hidden="true">${r.ic}</span><b>${esc(r.name)}</b><small>${esc(r.desc)}</small>${r.ok ? `<small class="bdate">${got[r.id] ? '✓ ' + esc(new Date(got[r.id] + 'T12:00').toLocaleDateString('nl-BE', { day: 'numeric', month: 'short' })) : '✓'}</small>` : r.goal > 1 ? `<div class="bar"><i style="width:${r.cur / r.goal * 100}%"></i></div><small>${r.cur.toLocaleString('nl-BE')} / ${r.goal.toLocaleString('nl-BE')}</small>` : ''}</div>`).join('')}</div></div>`;
}


// ---------- SOS: noodnummers ----------
// [nummer om te bellen, zoals getoond, naam, uitleg]
const SOS = [
  ['Noodgeval', 'big', [['112', '112', 'Euro-noodnummer', 'werkt in elk netwerk, ook zonder eigen bereik; Engels gaat'],
                        ['144', '144', 'Ambulance (Rettung)', 'ongeval, verwonding, onwel'],
                        ['140', '140', 'Bergredding (Alpin-Notruf)', 'ongeval op of naast de piste, lawine']]],
  ['Politie en brandweer', '', [['133', '133', 'Politie', 'ook voor aangifte van diefstal of een aanrijding op de piste'], ['122', '122', 'Brandweer', '']]],
  ['Dokter', '', [['141', '141', 'Dokter van wacht (Ärztenotdienst)', '’s avonds, ’s nachts en in het weekend'],
                  ['1450', '1450', 'Gezondheidslijn', 'advies: naar de dokter of niet?'],
                  ['+43641571010', '+43 6415 7101-0', 'Ziekenhuis Schwarzach', 'Kardinal Schwarzenberg Klinikum, dichtste ziekenhuis met spoed (±25 km)'],
                  ['+4314064343', '+43 1 406 43 43', 'Antigifcentrum Oostenrijk', '']]],
  ['Schade en verlies', '', [['+3278170170', '+32 78 170 170', 'Card Stop', 'bankkaart of bankapp blokkeren, 24/7'],
                             ['120', '120', 'Pechverhelping ÖAMTC', 'auto'], ['123', '123', 'Pechverhelping ARBÖ', 'auto'],
                             ['+431502070', '+43 1 502 07 0', 'Belgische ambassade Wenen', 'paspoort/identiteitskaart kwijt (kantooruren)'],
                             ['+3225014000', '+32 2 501 40 00', 'FOD Buitenlandse Zaken', 'Belgen in nood']]],
];
const telHref = n => 'tel:' + n.replace(/\s/g, '');
let sosEdgeOf = null;
function nearestPlace(p) {
  const r = P.nearestNode(p.lat, p.lon);
  if (!sosEdgeOf) { sosEdgeOf = new Int32Array(net.nodes.length).fill(-1); for (const [, , ei, , , path] of net.segs) for (const n of path || []) if (sosEdgeOf[n] < 0 || net.edges[sosEdgeOf[n]].k === 'l') sosEdgeOf[n] = ei; }
  const e = r.dist < 300 && sosEdgeOf[r.node] >= 0 ? net.edges[sosEdgeOf[r.node]] : null;
  let hut = null, hd = 250; net.huts.forEach(h => { const d = distM(p.lat, p.lon, h.lat, h.lon); if (d < hd) { hd = d; hut = h; } });
  return { e, dist: r.dist, hut, sector: e?.s != null ? net.sectors[e.s] : null };
}
function sosText(p) {
  const q = nearestPlace(p), ll = `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;
  const where = q.e ? (q.e.k === 'l' ? `Lift ${q.e.n || ''}` : `Piste ${q.e.r ? q.e.r + ' ' : ''}${q.e.n || ''}`).trim() : null;
  return {
    nl: [where && `bij ${where}`, q.hut && `vlak bij ${q.hut.n}`, q.sector && `sector ${q.sector}`].filter(Boolean).join(', '),
    de: `Notfall im Skigebiet ${net.name || 'Snow Space Salzburg'}${where ? ', ' + where.replace(/^Lift /, 'beim Lift ').replace(/^Piste /, 'auf der Piste ') : ''}${q.hut ? ', in der Nähe von ' + q.hut.n : ''}. Koordinaten: ${ll}.`,
    ll,
  };
}
function renderSosLoc() {
  const el = $('#sosloc'); if (!el || $('#v-sos').hidden) return;
  const p = group?.myPos();
  if (!p) { el.innerHTML = `<h2>Waar ben ik?</h2><p class="hint">${group?.error ? 'Geen gps: ' + esc(group.error) : 'Gps-positie zoeken… (sta locatie toe voor deze app)'}</p>`; return; }
  const t = sosText(p), ago = Math.round((Date.now() - p.ts) / 1000);
  el.innerHTML = `<h2>Waar ben ik?</h2>
    <p class="sosll"><b>${esc(t.ll)}</b> <small class="hint">±${p.acc} m · ${ago < 60 ? 'net nu' : Math.round(ago / 60) + ' min geleden'}</small></p>
    ${t.nl ? `<p>${esc(t.nl)}</p>` : ''}
    <p class="hint">Lees voor aan de hulpdienst (Duits):</p><blockquote class="sossay">${esc(t.de)}</blockquote>
    <div class="btns"><button id="sosshare">Deel mijn locatie</button></div>`;
  $('#sosshare').onclick = async () => {
    const txt = `${t.de}\nhttps://maps.google.com/?q=${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
    try { if (navigator.share) return await navigator.share({ text: txt }); } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(txt); toast('Locatie gekopieerd'); } catch { toast(t.ll); }
  };
}
// hotel + kamernummers (per lid; één persoon kan alles invullen, gedeeld via Firebase)
const HOTEL = { name: 'Hotel Waidmannsheil', addr: 'Wastlgasse 195, 5542 Flachau, Oostenrijk', tel: '+4364572368', telShow: '+43 6457 2368', web: 'https://www.hotel-waidmannsheil.at/' };
let rooms = store.get('rooms', {});      // { sleutel ('m3' of toestel-id): kamernummer }
function initRooms() { if (sync.configured) sync.onRooms(v => { rooms = v; store.set('rooms', rooms); if (!$('#v-sos').hidden) renderSOS(); }); }
function hotelCard() {
  const people = orderPeople(), b = cache.main?.net.base || net.base;   // startpunt van de planner = het hotel
  return `<div class="card"><h2>${esc(HOTEL.name)}</h2>
    <p>${esc(HOTEL.addr)}<br><small class="hint">naast starjet 1</small></p>
    <a class="sosrow" href="${telHref(HOTEL.tel)}"><span class="sosnum small">${esc(HOTEL.telShow)}</span><span><b>Receptie bellen</b><small>Duits/Engels</small></span><span class="sosbel" aria-hidden="true">Bel</span></a>
    <div class="btns"><a class="btnlink" href="https://www.google.com/maps/dir/?api=1&destination=${b.lat},${b.lon}" target="_blank" rel="noopener">Route (Google Maps)</a><a class="btnlink" href="${HOTEL.web}" target="_blank" rel="noopener">Website</a><button id="skihome" type="button">Ski naar het hotel</button></div>
    <h3 class="sub">Kamernummers</h3>
    <div class="rooms">${people.map(p => `<label class="room"><svg viewBox="-12 -12 24 24" aria-hidden="true">${personIcon(p.c || '#888')}</svg><span>${esc(p.n)}${p.key === meKey() ? ' (jij)' : ''}</span><input data-room="${esc(p.key)}" value="${esc(rooms[p.key] || '')}" inputmode="numeric" maxlength="6" placeholder="kamer" aria-label="Kamernummer ${esc(p.n)}"></label>`).join('')}</div>
    <p class="hint">${store.get('team', null) ? 'Iedereen kan alle kamernummers invullen' + (sync.configured ? '; ze worden gedeeld met de groep.' : ' (nog niet gedeeld: Firebase ontbreekt).') : 'Ontgrendel de ledenlijst in Groep om voor iedereen in te vullen.'}</p></div>`;
}
function renderSOS() {
  const el = $('#soslist'); if (!el) return;
  const ins = store.get('insurance', {}), team = store.get('team', null);
  el.innerHTML = SOS.slice(0, 3).map(([cat, cls, list]) => `<div class="card"><h2>${esc(cat)}</h2>${list.map(([num, show, name, sub]) => `
      <a class="sosrow ${cls}" href="${telHref(num)}"><span class="sosnum">${esc(show)}</span><span><b>${esc(name)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span><span class="sosbel" aria-hidden="true">Bel</span></a>`).join('')}</div>`).join('') +
    hotelCard() +
    SOS.slice(3).map(([cat, cls, list]) => `<div class="card"><h2>${esc(cat)}</h2>${list.map(([num, show, name, sub]) => `
      <a class="sosrow ${cls}" href="${telHref(num)}"><span class="sosnum">${esc(show)}</span><span><b>${esc(name)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span><span class="sosbel" aria-hidden="true">Bel</span></a>`).join('')}</div>`).join('') +
    `<div class="card"><h2>Mijn reisverzekering</h2>
      ${ins.tel ? `<a class="sosrow" href="${telHref(ins.tel)}"><span class="sosnum">${esc(ins.tel)}</span><span><b>${esc(ins.name || 'Bijstand')}</b>${ins.pol ? `<small>polis ${esc(ins.pol)}</small>` : ''}</span><span class="sosbel" aria-hidden="true">Bel</span></a>` : '<p class="hint">Vul het bijstandsnummer van je eigen verzekering in (staat op je verzekeringskaart of in de app van je bank of verzekeraar). Het blijft op deze gsm.</p>'}
      <details class="more"${ins.tel ? '' : ' open'}><summary>${ins.tel ? 'Wijzigen' : 'Invullen'}</summary>
        <div class="row"><label>Naam<input id="ins-name" value="${esc(ins.name || '')}" placeholder="bv. Europ Assistance"></label><label>Telefoon<input id="ins-tel" type="tel" value="${esc(ins.tel || '')}" placeholder="+32 …"></label></div>
        <div class="row"><label>Polisnummer<input id="ins-pol" value="${esc(ins.pol || '')}"></label></div>
        <div class="btns"><button id="ins-save" class="primary">Bewaar</button></div></details></div>
    ${team ? `<div class="card"><h2>${esc(team.name)}</h2>${team.members.map((m, i) => i === S.me.member ? '' : `<a class="sosrow" href="${telHref(m.tel)}"><span class="sosnum small">${esc(fmtTel(m.tel))}</span><span><b>${esc(m.first)} ${esc(m.last)}</b>${m.blood ? `<small>bloedgroep ${esc(m.blood)}</small>` : ''}</span><span class="sosbel" aria-hidden="true">Bel</span></a>`).join('')}</div>` : ''}
    <p class="hint">Nummers nagekeken in december 2026. Bij twijfel: altijd 112.</p>`;
  el.querySelectorAll('[data-room]').forEach(i => i.onchange = () => {
    const k = i.dataset.room, v = i.value.trim().slice(0, 6);
    if (v) rooms[k] = v; else delete rooms[k];
    store.set('rooms', rooms); sync.setRoom(k, v || null).catch(() => {}); toast(v ? `Kamer ${v} bewaard` : 'Kamer gewist');
  });
  $('#skihome').onclick = () => { ensureBigMap(); skiTo(net.base.node, net.base.name, { home: true }); };   // (huidig gebied)
  $('#ins-save').onclick = () => { store.set('insurance', { name: $('#ins-name').value.trim(), tel: $('#ins-tel').value.trim(), pol: $('#ins-pol').value.trim() }); renderSOS(); toast('Verzekering bewaard'); };
  renderSosLoc();
}

// ---------- hutten ----------
function initHuts() {
  const draw = () => {
    const q = $('#hq').value.toLowerCase(), ap = $('#onlyapres').checked, nw = $('#onlynew').checked;
    const by = {};
    net.huts.forEach((h, i) => { if ((ap && !h.apres) || (nw && hutInfo(h).v) || !(h.n + ' ' + net.sectors[h.s]).toLowerCase().includes(q)) return; (by[h.s] ??= []).push(i); });
    $('#hutlist').innerHTML = Object.entries(by).map(([s, ids]) => `<div class="card"><h2>${esc(net.sectors[s])}</h2>${ids.sort((a, b) => net.huts[b].ele - net.huts[a].ele).map(i => { const h = net.huts[i]; return `<div class="hut"><div><button type="button" class="hname" data-info="${i}"><b>${esc(h.n)}</b></button>${hutMark(h)} ${h.apres ? '<span class="ap">après-ski</span>' : ''}<small>${h.ele} m${h.addr ? ' · ' + esc(h.addr) : ''}</small></div><button data-hut="${i}">Ski hierheen</button></div>`; }).join('')}</div>`).join('') || '<p class="hint">Niets gevonden.</p>';
    $('#hutlist').querySelectorAll('[data-info]').forEach(b => b.onclick = () => onPick({ hut: b.dataset.info }));
    $('#hutlist').querySelectorAll('[data-hut]').forEach(b => b.onclick = () => { const h = net.huts[+b.dataset.hut]; ensureBigMap(); skiTo(h.node, h.n); });
  };
  drawHuts = draw;
  $('#hq').oninput = draw; $('#onlyapres').onchange = draw; $('#onlynew').onchange = draw; draw();
}

// ---------- voortgang ----------
function renderProgress() {
  if (!net || !$('#progress')) return;
  const per = net.sectors.map(() => ({ tot: 0, done: 0 }));
  let tot = 0, done = 0;
  net.edges.forEach((e, i) => { if (e.k !== 'p' && e.k !== 'r') return; tot += e.len; if (S.done.has(i)) done += e.len; if (e.s != null) { per[e.s].tot += e.len; if (S.done.has(i)) per[e.s].done += e.len; } });
  $('#progress').innerHTML = `<div class="card"><h2>${km(done, 0)} van ${km(tot, 0)} km gedaan</h2><div class="bar"><i style="width:${done / tot * 100}%"></i></div>
    ${per.map((p, i) => `<b>${esc(net.sectors[i])}</b> <span class="hint">${km(p.done)} / ${km(p.tot)} km</span><div class="bar"><i style="width:${p.tot ? p.done / p.tot * 100 : 0}%"></i></div>`).join('')}
    <p class="hint">Gedane pistes staan in het groen op de kaart. Tik op een piste op de kaart om ze zelf aan of uit te vinken.
    ${sync.configured ? 'De lijst is gedeeld met de hele groep.' : 'De lijst staat nu alleen op dit toestel; met Firebase delen jullie één lijst.'}</p>
    <div class="btns"><button id="reset">Alles wissen${sync.configured ? ' (voor de hele groep)' : ''}</button></div></div>`;
  $('#reset').onclick = () => {
    if (!$('#reset').dataset.sure) { $('#reset').dataset.sure = 1; $('#reset').textContent = 'Zeker? Tik nogmaals'; return; }
    S.done.clear(); saveDone(); sync.clearDone(S.area).catch(() => {}); doneChanged();
  };
}

boot().catch(e => { $('#status').textContent = 'Fout bij laden: ' + e.message; console.error(e); });
window.__ski = { get steps() { return planSteps; }, get P() { return P; }, rec: r => recordFix(r) };   // voor tests

// ---------- skipassen: foto, nummer (OCR op de gsm) en Skiline ----------
// Alleen op dit toestel bewaard (store 'passes'); er gaat niets naar Firebase.
const SKILINE = 'https://www.skiline.cc/';
let passes = store.get('passes', []), passEdit = null;
function savePasses() {
  try { store.set('passes', passes); return true; }
  catch { toast('Geheugen vol: verwijder een oude skipas of foto'); return false; }
}
function passOwners() {
  const team = store.get('team', null);
  return team ? team.members.map((m, i) => ({ key: 'm' + i, n: m.first + ' ' + m.last })) : [{ key: 'me', n: S.me.name || 'Ik' }];
}
const passOwnerName = p => passOwners().find(o => o.key === p.owner)?.n || p.ownerName || 'Skipas';
const fmtDay = d => d ? new Date(d + 'T12:00').toLocaleDateString('nl-BE', { day: 'numeric', month: 'short' }) : '';
function renderPasses() {
  const el = $('#passes'); if (!el) return;
  if (passEdit) return renderPassEdit(el);
  const mine = S.me.member != null ? 'm' + S.me.member : 'me';
  const list = [...passes].sort((a, b) => (b.owner === mine) - (a.owner === mine));
  el.innerHTML = `<h2>Skipassen</h2>
    ${list.length ? list.map(p => `<div class="pass">
      <button type="button" class="pthumb" data-pview="${p.id}" aria-label="Foto van de skipas tonen">${p.photo ? `<img src="${p.photo}" alt="">` : '🎫'}</button>
      <div class="pinfo"><b>${esc(passOwnerName(p))}${p.owner === mine ? ' (jij)' : ''}</b><span class="pnr">${esc(pass.fmtNumber(p.nr || '–'))}</span>
        <small>${[p.type, p.from || p.to ? `geldig ${fmtDay(p.from)}${p.to ? ' – ' + fmtDay(p.to) : ''}` : ''].filter(Boolean).map(esc).join(' · ')}</small>
        <div class="pbtns"><button type="button" class="skiline" data-pline="${p.id}" ${p.nr ? '' : 'disabled'}>Skiline</button><button type="button" data-pcopy="${p.id}" ${p.nr ? '' : 'disabled'}>Kopieer</button><button type="button" data-pedit="${p.id}">Wijzig</button></div></div></div>`).join('')
    : '<p class="hint">Neem een foto van de achterkant van je skipas. De app leest het kaartnummer en bewaart pas en foto op deze gsm. Met <b>Skiline</b> zie je daarna je liften, hoogtemeters en skidagen.</p>'}
    <label class="btnfile primary"><input type="file" id="passfile" accept="image/*" capture="environment">📷 Skipas toevoegen</label>
    <p class="hint">Alleen op deze gsm bewaard, niet gedeeld met de groep.</p>`;
  $('#passfile').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) startPass(f); };
  el.querySelectorAll('[data-pview]').forEach(b => b.onclick = () => viewPass(passes.find(p => p.id === b.dataset.pview)));
  el.querySelectorAll('[data-pline]').forEach(b => b.onclick = () => openSkiline(passes.find(p => p.id === b.dataset.pline)));
  el.querySelectorAll('[data-pcopy]').forEach(b => b.onclick = () => copyNr(passes.find(p => p.id === b.dataset.pcopy)));
  el.querySelectorAll('[data-pedit]').forEach(b => b.onclick = () => { passEdit = { ...passes.find(p => p.id === b.dataset.pedit) }; renderPasses(); });
}
async function copyNr(p) {
  try { await navigator.clipboard.writeText(p.nr); toast('Nummer gekopieerd'); return true; }
  catch { toast('Kopiëren lukte niet: ' + p.nr); return false; }
}
// Skiline openen; het nummer staat al op het klembord, zodat je het daar meteen kunt plakken
async function openSkiline(p) {
  const w = window.open(SKILINE, '_blank', 'noopener');
  await copyNr(p);
  toast('Nummer gekopieerd: plak het in Skiline bij "Skipas toevoegen"');
  if (!w) location.href = SKILINE;
}
function viewPass(p) {
  const v = $('#viewer');
  v.innerHTML = `<div class="vbox"><h3>${esc(passOwnerName(p))}</h3>${p.photo ? `<img src="${p.photo}" alt="Foto van de skipas">` : ''}<p class="pnr big">${esc(pass.fmtNumber(p.nr || ''))}</p><button type="button" id="vclose" class="primary">Sluiten</button></div>`;
  v.hidden = false; v.onclick = e => { if (e.target === v || e.target.id === 'vclose') v.hidden = true; };
}
async function startPass(file) {
  let img;
  try { img = await pass.loadImage(file); } catch (e) { toast(e.message); return; }
  const mine = S.me.member != null ? 'm' + S.me.member : 'me';
  passEdit = { id: 'p' + Date.now().toString(36), owner: passes.some(p => p.owner === mine) ? '' : mine, nr: '', type: 'Ski amadé', from: '', to: '',
    photo: pass.photoData(img), reading: 'Nummer lezen…', isNew: true };
  renderPasses();
  try {
    const { found } = await pass.scan(img, (status, pr) => {
      if (!passEdit?.reading) return;
      passEdit.reading = /recogniz/.test(status) ? `Nummer lezen… ${Math.round((pr || 0) * 100)}%` : 'Tekstherkenning laden… (eenmalig)';
      const r = $('#preading'); if (r) r.textContent = passEdit.reading;
    });
    if (!passEdit) return;
    passEdit.reading = null;
    if (found) { passEdit.nr = found.nr; passEdit.note = found.score <= 2 ? 'Gevonden. Controleer het nummer met de pas.' : 'Niet zeker: controleer en verbeter het nummer.'; }
    else passEdit.note = 'Geen nummer gevonden. Typ het over, of neem een scherpere foto van de achterkant.';
  } catch (e) {
    if (!passEdit) return;
    passEdit.reading = null; passEdit.note = 'Tekstherkenning niet beschikbaar (' + e.message + '). Typ het nummer over.';
  }
  const inp = $('#pnr'); if (!inp) return;
  if (!inp.value && passEdit.nr) inp.value = pass.fmtNumber(passEdit.nr).replace(/ /g, '');
  else passEdit.nr = inp.value.toUpperCase().replace(/[^0-9A-Z-]/g, '');
  $('#preading').textContent = passEdit.note || '';
}
function renderPassEdit(el) {
  const p = passEdit, owners = passOwners();
  el.innerHTML = `<h2>${p.isNew ? 'Skipas toevoegen' : 'Skipas wijzigen'}</h2>
    ${p.photo ? `<img class="pphoto" src="${p.photo}" alt="Foto van de skipas">` : ''}
    <p class="hint" id="preading">${esc(p.reading || p.note || '')}</p>
    <label>Van wie<select id="powner"><option value="">Kies…</option>${owners.map(o => `<option value="${o.key}"${o.key === p.owner ? ' selected' : ''}>${esc(o.n)}</option>`).join('')}</select></label>
    <label>Kaartnummer<input id="pnr" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(p.nr)}" placeholder="${p.reading ? 'wordt gelezen…' : '23 cijfers op de achterkant'}"></label>
    <p class="fnote">Tip: op de iPhone kun je ook in het vak tikken en <b>Scan tekst</b> kiezen.</p>
    <div class="row"><label>Soort pas<input id="ptype" value="${esc(p.type || '')}" placeholder="bv. Ski amadé 6 dagen"></label></div>
    <div class="row"><label>Geldig vanaf<input id="pfrom" type="date" value="${esc(p.from || '')}"></label><label>Tot en met<input id="pto" type="date" value="${esc(p.to || '')}"></label></div>
    <div class="btns"><button type="button" class="primary" id="psave">Bewaar</button><button type="button" id="pcancel">Annuleer</button>${p.isNew ? '' : '<button type="button" class="danger" id="pdel">Verwijder</button>'}</div>`;
  const keep = () => Object.assign(passEdit, { owner: $('#powner').value, nr: $('#pnr').value.toUpperCase().replace(/[^0-9A-Z-]/g, ''), type: $('#ptype').value.trim(), from: $('#pfrom').value, to: $('#pto').value });
  ['powner', 'pnr', 'ptype', 'pfrom', 'pto'].forEach(id => $('#' + id).oninput = keep);
  $('#psave').onclick = () => {
    keep();
    if (!passEdit.owner) { toast('Kies van wie de skipas is'); return; }
    const { reading, note, isNew, ...rec } = passEdit; void reading; void note; void isNew;
    const i = passes.findIndex(x => x.id === rec.id);
    if (i >= 0) passes[i] = rec; else passes.push(rec);
    if (savePasses()) { passEdit = null; renderPasses(); toast('Skipas bewaard'); }
  };
  $('#pcancel').onclick = () => { passEdit = null; renderPasses(); };
  const d = $('#pdel');
  if (d) d.onclick = () => {
    if (!d.dataset.sure) { d.dataset.sure = 1; d.textContent = 'Zeker verwijderen?'; return; }
    passes = passes.filter(x => x.id !== passEdit.id); savePasses(); passEdit = null; renderPasses();
  };
}

// ---------- webcams ----------
// Stilstaande beelden van snow-space.com (elke ±10 min vernieuwd) + link naar het livebeeld (feratel / Panomax)
const FERATEL = id => `https://webtv.feratel.com/webtv/?design=v5&cam=${id}&c1=0&c2=0&c8=0&lg=de`;
const CAMS = [
  { n: 'Flachau – Flying Cam', s: 'panorama over Flachau', img: 441, live: FERATEL(75600) },
  { n: 'Flachau – Achterjet bergstation', s: 'sector Flachau', img: 215, live: FERATEL(5216) },
  { n: 'Wagrain – Flying Mozart 360°', s: 'sector Grießenkareck', img: 1925, live: 'https://snow-space.panomax.com/flying-mozart', pano: true },
  { n: 'Wagrain – Grafenberg', s: 'sector Grafenberg', img: 223, live: FERATEL(5292) },
  { n: 'St. Johann – Gernkogel top', s: 'sector St. Johann – Alpendorf', img: 219, live: FERATEL(5285) },
];
const CAM_LINKS = [
  ['Alle webcams Snow Space Salzburg', 'https://www.snow-space.com/de/winter/informationen-skigebiet/live/webcams'],
  ['Zauchensee – Weltcuparena (feratel)', FERATEL(5272)],
  ['Zauchensee – Gamskogelhütte (feratel)', FERATEL(5270)],
  ['Zauchensee – alle webcams (feratel)', 'https://www.feratel.com/en/webcams/austria/salzburg/zauchensee.html'],
  ['Obertauern – webcams (obertauern.com)', 'https://www.obertauern.com/'],
];
const camSrc = c => `https://www.snow-space.com/var/webcams/${c.img}-613x345.jpg?t=${Math.floor(Date.now() / 6e5)}`;   // per 10 min een vers beeld
function renderCams() {
  const el = $('#cams'); if (!el) return;
  el.innerHTML = `<div class="card"><h2>Webcams <small class="hint">Snow Space Salzburg</small></h2>
      <p class="hint">Tik op een beeld om het groot te zien, <b>Live</b> opent de bewegende camera.</p>
      <div class="btns"><button type="button" id="camrefresh">Vernieuwen</button></div></div>
    ${CAMS.map((c, i) => `<div class="card cam"><button type="button" class="camimg" data-cam="${i}" aria-label="${esc(c.n)} groot tonen"><img loading="lazy" alt="${esc(c.n)}" src="${camSrc(c)}" onerror="this.closest('.cam').classList.add('off')"></button>
      <div class="camrow"><div><b>${esc(c.n)}</b><small>${esc(c.s)}${c.pano ? ' · 360°-panorama' : ''}</small><small class="camerr">Beeld nu niet beschikbaar</small></div><a class="btnlink" href="${c.live}" target="_blank" rel="noopener">Live</a></div></div>`).join('')}
    <div class="card"><h2>Meer webcams</h2>${CAM_LINKS.map(([n, u]) => `<a class="camlink" href="${u}" target="_blank" rel="noopener">${esc(n)}<span aria-hidden="true">›</span></a>`).join('')}
      <p class="hint">Bron: snow-space.com, feratel en Panomax. Beelden worden niet bewaard (offline niet beschikbaar).</p></div>`;
  $('#camrefresh').onclick = () => { el.querySelectorAll('.cam img').forEach((im, i) => { im.closest('.cam').classList.remove('off'); im.src = camSrc(CAMS[i]).replace(/t=\d+/, 't=' + Date.now()); }); toast('Webcams vernieuwd'); };
  el.querySelectorAll('[data-cam]').forEach(b => b.onclick = () => {
    const c = CAMS[+b.dataset.cam], v = $('#viewer');
    v.innerHTML = `<div class="vbox"><h3>${esc(c.n)}</h3><img src="${b.querySelector('img').src.replace('613x345', '1265x460')}" alt="${esc(c.n)}" onerror="this.src='${b.querySelector('img').src}'"><div class="btns"><a class="btnlink" href="${c.live}" target="_blank" rel="noopener">Live</a><button type="button" id="vclose" class="primary">Sluiten</button></div></div>`;
    v.hidden = false; v.onclick = e => { if (e.target === v || e.target.id === 'vclose') v.hidden = true; };
  });
}

// ---------- aftellen naar de skireis ----------
const TRIP = { start: new Date('2027-01-23T00:00:00+01:00'), days: 8 };
function initCountdown() {
  const el = $('#countdown'); if (!el) return;
  let cdTimer = null;
  const tick = () => {
    const now = new Date(), ms = TRIP.start - now;
    if (ms > 0) {
      const d = Math.floor(ms / 864e5), h = Math.floor(ms / 36e5) % 24, m = Math.floor(ms / 6e4) % 60, sec = Math.floor(ms / 1e3) % 60;
      el.hidden = false;
      el.innerHTML = `<div class="cdtitle">Nog even… <small>Flachau, zaterdag 23 januari 2027</small></div>
        <div class="cd"><div><b>${d}</b><span>${d === 1 ? 'dag' : 'dagen'}</span></div><div><b>${h}</b><span>uur</span></div><div><b>${String(m).padStart(2, '0')}</b><span>min</span></div><div><b>${String(sec).padStart(2, '0')}</b><span>sec</span></div></div>`;
      return;
    }
    const day = Math.floor(-ms / 864e5) + 1;
    if (day <= TRIP.days) { el.hidden = false; el.innerHTML = `<div class="cdtitle">${day === 1 ? 'Aankomst in Flachau!' : day === TRIP.days ? 'Laatste dag: geniet ervan!' : 'Skireis'} <small>dag ${day} van ${TRIP.days}</small></div>`; }
    else { el.hidden = true; clearInterval(cdTimer); }
  };
  tick();
  if (el.hidden) return;
  cdTimer = setInterval(() => { if (!$('#v-plan').hidden && !document.hidden) tick(); }, 1000);
}
