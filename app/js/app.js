import { Planner, fromSec, toSec } from './planner.js';
import { SkiMap, esc } from './map.js';
import { Group, COLORS, INTERVAL } from './group.js';
import { Sync } from './sync.js';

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
function doneChanged() { bigMap?.showDone(S.done); miniMap?.showDone(S.done); renderProgress(); }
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

// ---------- skigebieden ----------
const AREAS = { main: 'data/net.json', zauchensee: 'data/zauchensee.json', obertauern: 'data/obertauern.json' };
const cache = {};
async function setArea(id) {
  if (!cache[id]) { const n = await (await fetch(AREAS[id])).json(); cache[id] = { net: n, P: new Planner(n) }; }
  S.area = id; net = cache[id].net; P = cache[id].P;
  loadDone();
  plan = null; planSteps = []; setFollow(false); $('#result').innerHTML = '';
  const kmTot = Math.round(net.edges.filter(e => e.k === 'p' || e.k === 'r').reduce((a, e) => a + e.len, 0) / 1000);
  $('#status').textContent = `${net.name || 'Snow Space Salzburg'} · ${kmTot} km piste · ${net.huts.length} hutten · start ${net.base.name}`;
  $('#travel').hidden = !net.travel; $('#travel').textContent = net.travel ? 'Uitstapdag: ' + net.travel : '';
  if (bigMap) { bigMap = null; if (!$('#v-map').hidden) ensureBigMap(); }
  drawHuts?.(); renderProgress(); subscribeDone();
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
  initTabs(); initAreas(); initPlan(); initGroup(); initHuts(); renderProgress();
  restorePlan();
  if (store.get('sharing', false)) group.setSharing(true);
  if ('serviceWorker' in navigator && location.protocol === 'https:' && !location.hostname.endsWith('claude.ai')) navigator.serviceWorker.register('sw.js').catch(() => {});
}

// ---------- tabs ----------
function initTabs() {
  document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => show(b.dataset.v));
  const v = location.hash.slice(1); if (['plan', 'map', 'group', 'huts', 'done'].includes(v)) show(v);
  addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h) show(h, false); });
}
function show(v, push = true) {
  document.querySelectorAll('.view').forEach(s => s.hidden = s.id !== 'v-' + v);
  document.querySelectorAll('.tabs button').forEach(b => b.dataset.v === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  if (push && location.hash !== '#' + v) history.replaceState(null, '', '#' + v);
  if (v === 'map') ensureBigMap();
  if (v === 'done') renderProgress();
}

// ---------- planner ----------
const FIELDS = ['kmAM', 'kmPM', 'kmDay', 'start', 'lunchAt', 'lunch', 'endAt', 'pause', 'tempo', 'black'];
function formVals() {
  const mode = document.querySelector('input[name=mode]:checked').value;
  return { mode, end: $('#e-apres').checked ? 'apres' : 'hotel',
    kmAM: +$('#kmAM').value, kmPM: +$('#kmPM').value, kmDay: +$('#kmDay').value,
    start: $('#start').value || '09:00', lunchAt: $('#lunchAt').value || '13:00', lunch: +$('#lunch').value,
    endAt: $('#endAt').value || '16:00', pause: +$('#pause').value, tempo: +$('#tempo').value, black: $('#black').value };
}
function restoreForm() {
  const f = S.form; if (!f) return toggleMode();
  const m = document.querySelector(`input[name=mode][value=${f.mode || 'half'}]`); if (m) m.checked = true;
  $('#e-apres').checked = f.end !== 'hotel'; $('#e-hotel').checked = f.end === 'hotel';
  for (const k of FIELDS) if (f[k] != null && $('#' + k)) $('#' + k).value = f[k];
  toggleMode();
}
function toggleMode() {
  const mode = document.querySelector('input[name=mode]:checked').value;
  $('#halfrow').hidden = mode !== 'half'; $('#dayrow').hidden = mode !== 'day'; $('#fillhint').hidden = mode !== 'fill';
}
function initPlan() {
  document.querySelectorAll('input[name=mode]').forEach(r => r.onchange = toggleMode);
  $('#planform').onsubmit = e => { e.preventDefault(); S.seed = 1; runPlan(); };
  $('#again').onclick = () => { S.seed++; runPlan(); };
}
function planOpts(f, done) {
  const o = { done, startTime: f.start, lunchAt: f.lunchAt, lunchMin: f.lunch, endAt: f.endAt, end: f.end,
    black: f.black, pauseMin: f.pause, pauseEvery: f.pause ? 75 : 9999, seed: S.seed };
  if (f.mode === 'day') o.kmDay = f.kmDay; else if (f.mode === 'half') Object.assign(o, { kmAM: f.kmAM, kmPM: f.kmPM });
  return o;
}
function runPlan() {
  const f = formVals(); S.form = f; store.set('form', f);
  $('#go').textContent = 'Bezig…';
  setTimeout(() => {              // UI eerst laten tekenen
    makePlan(f, new Set(S.done));
    store.set('plan', { date: today(), area: S.area, form: f, seed: S.seed, done: [...plan.doneAtStart].map(keyOf), progress: -1, follow: false });
    S.progress = -1; setFollow(false);
    $('#go').textContent = 'Plan route';
    renderPlan(f);
  }, 20);
}
function makePlan(f, done) {
  P.tempo = f.tempo;
  plan = P.planDay(planOpts(f, done));
  plan.doneAtStart = done;
  planSteps = [...plan.am.steps, ...plan.pm.steps];
}
// het plan van vandaag terugzetten na het herladen van de app (zelfde invoer = zelfde route)
async function restorePlan() {
  const sp = store.get('plan', null);
  if (!sp || sp.date !== today()) return;
  if (sp.area !== S.area) { if (sp.area !== 'main') { S.exc = true; store.set('exc', true); initAreas(); $('#a-' + sp.area).checked = true; } await setArea(sp.area); }
  S.seed = sp.seed;
  makePlan(sp.form, new Set(sp.done.map(k => eiOfKey.get(k)).filter(i => i != null)));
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
    if (!r || r.type !== 'run') { r = { type: 'run', t0: l.t0, len: 0, names: [], d: l.d }; rows.push(r); }
    r.len += l.len;
    if ((RANK[l.d] ?? 0) > (RANK[r.d] ?? 0)) r.d = l.d;
    if (l.len >= 150 && l.name !== 'piste' && !r.names.some(n => n.name === l.name)) r.names.push({ name: l.name, d: l.d, r: net.edges[l.ei]?.r });
  }
  return rows;
}
const refBadge = (r, d) => r ? `<span class="refb ${d || ''}">${esc(r)}</span>` : '';
function rowHtml(r) {
  if (r.type === 'lift') return `<li><time>${fromSec(r.t0)}</time><i class="ic lift"></i><div><b>${esc(r.name)}</b><small>lift · ${km(r.len)} km</small></div></li>`;
  if (r.type === 'walk') return `<li><time>${fromSec(r.t0)}</time><i class="ic walk"></i><div><b>${r.len} m te voet</b><small>ski's af of schuiven</small></div></li>`;
  if (r.type === 'pause') return `<li class="stop"><time>${fromSec(r.t0)}</time><i class="ic pause"></i><div><b>Pauze: ${esc(r.hut.n)}</b><small>${r.min} min · ${r.hut.ele} m</small></div></li>`;
  if (r.type === 'lunch') return `<li class="stop"><time>${fromSec(r.t0)}</time><i class="ic lunch"></i><div><b>Lunch: ${esc(r.hut.n)}</b><small>${r.hut.ele} m · ${r.min} min${r.hut.desc ? ' · ' + esc(r.hut.desc.slice(0, 90)) + '…' : ''}</small></div></li>`;
  if (r.type === 'apres') return `<li class="stop"><time>${fromSec(r.t0)}</time><i class="ic apres"></i><div><b>Après-ski: ${esc(r.hut.n)}</b><small>${r.descent ? `daarna ${km(r.descent.km * 1000)} km afdaling naar het hotel, zonder lift (±${r.descent.minutes} min)` : 'aan het startpunt'}</small></div></li>`;
  if (r.type === 'home') return `<li class="stop"><time>${fromSec(r.t0)}</time><i class="ic home"></i><div><b>Terug aan ${esc(net.base.name)}</b></div></li>`;
  const names = r.names.length ? r.names.map(n => `<span class="pill" style="box-shadow:inset 3px 0 0 ${DCOL[n.d]}">${refBadge(n.r, n.d)}${esc(n.name)}</span>`).join('') : '<span class="pill">verbindingspiste</span>';
  return `<li><time>${fromSec(r.t0)}</time><i class="ic" style="background:${DCOL[r.d] || '#888'}"></i><div><b>Afdaling · ${km(r.len)} km</b><div>${names}</div></div></li>`;
}
function renderPlan(f) {
  const steps = planSteps;
  const S1 = P.summarize(plan.am.steps), S2 = P.summarize(plan.pm.steps), all = P.summarize(steps);
  const seen = new Set(), segs = P.net.segs, doneStart = plan.doneAtStart;
  const newKm = steps.reduce((a, s) => { const [, , ei, len] = segs[s.si]; if ((net.edges[ei].k === 'p' || net.edges[ei].k === 'r') && !doneStart.has(ei) && !seen.has(s.si)) { seen.add(s.si); return a + len; } return a; }, 0);
  const lunch = plan.lunch, end = fromSec(plan.pm.t1);
  const want = f.mode === 'day' ? f.kmDay : f.mode === 'half' ? f.kmAM + f.kmPM : null;
  const pauseRows = p => p.pauses.map(x => ({ type: 'pause', t0: x.t0, hut: x.hut, min: Math.round((x.t1 - x.t0) / 60) }));
  const byTime = rows => rows.sort((a, b) => a.t0 - b.t0);
  const rows = [...byTime([...legsToRows(S1.legs), ...pauseRows(plan.am)]),
    ...(lunch ? [{ type: 'lunch', hut: lunch, t0: plan.am.t1, min: plan.lunchMin }] : []),
    ...byTime([...legsToRows(S2.legs), ...pauseRows(plan.pm)]),
    plan.apres ? { type: 'apres', hut: plan.apres, t0: plan.pm.t1, descent: plan.descent } : { type: 'home', t0: plan.pm.t1 }];
  // pistes van vandaag, in volgorde
  const order = [], inOrder = new Set();
  for (const s of steps) { const e = net.edges[s.ei]; if ((e.k === 'p' || e.k === 'r') && !inOrder.has(s.ei) && e.len >= 150) { inOrder.add(s.ei); order.push(s.ei); } }
  const hutsOn = all.huts.filter(h => h.ele > 1000 || h.apres);
  const early = f.mode !== 'fill' && plan.am.t1 < toSec(f.lunchAt) - 45 * 60;
  $('#result').innerHTML = `
    <div class="stats">
      <div><b>${km(all.skiKm * 1000)} km</b><span>afdaling (${km(newKm)} km nieuw)</span></div>
      <div><b>${km(all.liftKm * 1000)} km</b><span>met de lift</span></div>
      <div><b>${all.walkM} m</b><span>te voet (${all.walks.length}×)</span></div>
      <div><b>${fromSec(plan.am.t0)}–${end}</b><span>${plan.apres ? 'tot de après-ski' : 'terug aan ' + (S.area === 'main' ? 'starjet 1' : 'het startpunt')}</span></div>
    </div>
    ${want && Math.abs(all.skiKm - want) > 4 ? `<p class="warn">Gevraagd ${want} km, gepland ${km(all.skiKm * 1000)} km: binnen het dagritme (lunch ${f.lunchAt}, einde ${f.endAt}) past het niet precies.</p>` : ''}
    ${early ? `<p class="warn">De voormiddag is al om ${fromSec(plan.am.t1)} klaar. Kies <b>Dagritme</b> om de tijd tot de lunch (${f.lunchAt}) te vullen, of vraag meer km.</p>` : ''}
    ${plan.blackKm > 0.05 ? `<p class="hint">Zwart vandaag: ${km(plan.blackKm * 1000)} km (${Math.round(plan.blackKm / Math.max(all.skiKm, .1) * 100)}%).</p>` : ''}
    <h3 class="sub">Pistes van vandaag</h3>
    <div class="order">${order.map((ei, i) => { const e = net.edges[ei]; return `<span class="pill${doneStart.has(ei) ? ' again' : ''}" style="box-shadow:inset 3px 0 0 ${DCOL[e.d]}"><small>${i + 1}.</small> ${refBadge(e.r, e.d)}${esc(e.n || 'piste')}</span>`; }).join('')}</div>
    <div class="mini"><svg id="mini" role="img" aria-label="Route op de kaart"></svg></div>
    <div class="btns"><button id="follow" class="primary">Start: volg de route</button><button id="toMap">Grote kaart</button></div>
    <h3 class="sub">Dagverloop</h3>
    <ol class="tl">${rows.map(rowHtml).join('')}</ol>
    <h3 class="sub">Hutten en bars onderweg</h3>
    <p class="hint">${hutsOn.map(h => `${esc(h.n)}${h.at ? ` (${h.at})` : ''}${h.apres ? ' · après-ski' : ''}`).join(' · ') || 'Geen'}</p>
    <div class="btns"><button id="markDone">Alle pistes van vandaag afvinken</button></div>
    <p class="hint">Tijden zijn een schatting (tempo “${$('#tempo').selectedOptions[0].text}”, ±3 min wachten per lift). Liften: ${net.lifts_open}–${net.lifts_close}, check ter plaatse. Grijze pistes in de lijst deden jullie al eerder.</p>`;
  miniMap = new SkiMap($('#mini'), net, {});
  miniMap.showDone(S.done);
  miniMap.showRoute(P.geometry(steps));
  miniMap.setProgress(S.progress);
  $('#toMap').onclick = () => { show('map'); bigMap.showRoute(P.geometry(steps)); bigMap.setProgress(S.progress); };
  $('#follow').onclick = () => { setFollow(!S.follow); if (S.follow) show('map'); };
  $('#follow').textContent = S.follow ? 'Stop met volgen' : 'Start: volg de route';
  $('#markDone').onclick = () => { const n = markDone(plan.today).length; $('#markDone').textContent = n ? `${n} pistes afgevinkt ✓` : 'Alles was al afgevinkt'; };
}

// ---------- route volgen ----------
function setFollow(on) {
  S.follow = !!on && !!plan;
  group?.need('follow', S.follow);
  if ($('#follow')) $('#follow').textContent = S.follow ? 'Stop met volgen' : 'Start: volg de route';
  if (S.follow) { ensureBigMap(); bigMap.showRoute(P.geometry(planSteps), { fitTo: S.progress < 0 }); bigMap.setProgress(S.progress); }
  renderFollow(); savePlanState();
}
const distM = (la1, lo1, la2, lo2) => Math.hypot((la2 - la1) * 111320, (lo2 - lo1) * 111320 * Math.cos(la1 * Math.PI / 180));
function onFix(rec) {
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
    if (added.length) {
      const named = [...new Set(added.filter(ei => net.edges[ei].n || net.edges[ei].r).map(ei => (net.edges[ei].r ? net.edges[ei].r + ' ' : '') + (net.edges[ei].n || '')))];
      toast(named.length ? '✓ Gedaan: ' + named.join(' · ') : `✓ ${added.length} piste${added.length > 1 ? 's' : ''} gedaan`);
    }
    savePlanState();
  }
  renderFollow();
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
  const pct = Math.round((S.progress + 1) / planSteps.length * 100);
  const pos = group.myPos();
  el.innerHTML = `<div><b>${S.progress < 0 ? 'Start: ' + esc(label(planSteps[0])) : 'Nu: ' + esc(label(cur))}</b>
    <small>${next ? `volgende: ${esc(label(next))} (gepland ${fromSec(next.t0)})` : 'einde van de route'} · ${pct}% afgelegd${pos ? '' : ' · wacht op gps…'}</small></div>
    <button id="fstop" aria-label="Stop met volgen">Stop</button>`;
  $('#fstop').onclick = () => setFollow(false);
}
let toastT;
function toast(msg) { const el = $('#toast'); el.textContent = msg; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => el.hidden = true, 4000); }

// ---------- grote kaart ----------
function ensureBigMap() {
  if (bigMap) { bigMap.rescale(); return; }
  bigMap = new SkiMap($('#map'), net, { onPick });
  bigMap.showHuts(net.huts);
  bigMap.showDone(S.done);
  const layers = store.get('layers', {});
  document.querySelectorAll('#legend [data-layer]').forEach(cb => {
    cb.checked = layers[cb.dataset.layer] !== false; bigMap.setLayer(cb.dataset.layer, cb.checked);
    cb.onchange = () => { layers[cb.dataset.layer] = cb.checked; store.set('layers', layers); bigMap.setLayer(cb.dataset.layer, cb.checked); };
  });
  if (S.follow && plan) { bigMap.showRoute(P.geometry(planSteps), { fitTo: false }); bigMap.setProgress(S.progress); }
  renderGroup();
  $('#zin').onclick = () => bigMap.zoom(.7); $('#zout').onclick = () => bigMap.zoom(1 / .7);
  $('#zall').onclick = () => { if (!S.follow) bigMap.showRoute([], { dim: false, fitTo: false }); bigMap.fitAll(); };
  $('#zme').onclick = () => { const p = group.myPos(); if (p) bigMap.center(p.lat, p.lon); else bigMap.center(net.base.lat, net.base.lon); };
}
function myNode() {
  const p = group.myPos();
  if (p) { const r = P.nearestNode(p.lat, p.lon); if (r.dist < 400) return { node: r.node, gps: true, dist: r.dist }; }
  return { node: net.base.node, gps: false };
}
function skiTo(node, label) {
  const from = myNode();
  const now = new Date(), t = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const r = P.skiTo(from.node, node, t);
  show('map');
  if (!r) { sheet(`<h3>Geen route gevonden</h3>`); return; }
  if (S.follow) setFollow(false);
  bigMap.showRoute(P.geometry(r.steps));
  const s = P.summarize(r.steps), rows = legsToRows(s.legs);
  const lifts = rows.filter(x => x.type === 'lift').map(x => esc(x.name)).join(' → ');
  sheet(`<h3>Naar ${esc(label)}</h3><p>±${r.minutes} min · ${km(s.skiKm * 1000)} km afdaling · ${km(s.liftKm * 1000)} km lift · ${s.walkM} m te voet</p>
    <p class="hint">${lifts ? 'Liften: ' + lifts : 'Alleen afdalen'}${from.gps ? '' : ' · start: hotel (geen gps-positie)'}</p>
    <div class="btns"><button id="sclose">Sluiten</button></div>`);
}
function sheet(html) { const el = $('#sheet'); el.innerHTML = html; el.hidden = false; const c = $('#sclose'); if (c) c.onclick = () => el.hidden = true; }
function onPick(d) {
  if (d.hut != null) {
    const h = net.huts[+d.hut];
    sheet(`<h3>${esc(h.n)}</h3><p class="hint">${esc(net.sectors[h.s])} · ${h.ele} m${h.apres ? ' · après-ski' : ''}</p>${h.desc ? `<p>${esc(h.desc)}</p>` : ''}
      <div class="btns"><button class="primary" id="sgo">Ski hierheen</button><button id="sclose">Sluiten</button></div>`);
    $('#sgo').onclick = () => skiTo(h.node, h.n);
  } else if (d.person) {
    const p = group.people.get(d.person); if (!p) return;
    sheet(`<h3>${esc(p.name)}</h3><p class="hint">${p.me ? 'Dat ben jij' : `${Math.round((Date.now() - p.ts) / 60000)} min geleden`}</p>
      <div class="btns">${p.me ? '' : '<button class="primary" id="sgo">Ski naar ' + esc(p.name) + '</button>'}<button id="sclose">Sluiten</button></div>`);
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
  else hint = group.sharing ? `Je deelt je positie met de groep, elke ${INTERVAL / 1000} seconden, zolang de app open is.` : 'Je deelt je positie niet. De anderen zien je niet op de kaart.';
  $('#sharehint').textContent = hint;
  $('#people').innerHTML = `<div class="card plist"><h2>Wie is waar</h2>${list.length ? list.map(p => `<div class="p"><i class="sw" style="background:${p.color}"></i><div><b>${esc(p.name)}${p.me ? ' (jij)' : ''}</b><small>${p.ago < 1 ? 'net nu' : p.ago + ' min geleden'} · ±${p.acc} m${p.me && !group.sharing ? ' · alleen voor jou zichtbaar' : ''}</small></div>${p.me ? '' : `<button data-ski="${p.id}">Ski naar</button>`}</div>`).join('') : '<p class="hint">Nog niemand deelt een positie.</p>'}</div>`;
  $('#people').querySelectorAll('[data-ski]').forEach(b => b.onclick = () => { const p = group.people.get(b.dataset.ski); skiTo(P.nearestNode(p.lat, p.lon).node, p.name); });
  if (bigMap) bigMap.showPeople(list);
}

// ---------- hutten ----------
function initHuts() {
  const draw = () => {
    const q = $('#hq').value.toLowerCase(), ap = $('#onlyapres').checked;
    const by = {};
    net.huts.forEach((h, i) => { if ((ap && !h.apres) || !(h.n + ' ' + net.sectors[h.s]).toLowerCase().includes(q)) return; (by[h.s] ??= []).push(i); });
    $('#hutlist').innerHTML = Object.entries(by).map(([s, ids]) => `<div class="card"><h2>${esc(net.sectors[s])}</h2>${ids.sort((a, b) => net.huts[b].ele - net.huts[a].ele).map(i => { const h = net.huts[i]; return `<div class="hut"><div><b>${esc(h.n)}</b> ${h.apres ? '<span class="ap">après-ski</span>' : ''}<small>${h.ele} m${h.addr ? ' · ' + esc(h.addr) : ''}</small></div><button data-hut="${i}">Ski hierheen</button></div>`; }).join('')}</div>`).join('') || '<p class="hint">Niets gevonden.</p>';
    $('#hutlist').querySelectorAll('[data-hut]').forEach(b => b.onclick = () => { const h = net.huts[+b.dataset.hut]; ensureBigMap(); skiTo(h.node, h.n); });
  };
  drawHuts = draw;
  $('#hq').oninput = draw; $('#onlyapres').onchange = draw; draw();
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
