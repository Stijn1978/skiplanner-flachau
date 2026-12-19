import { Planner, fromSec, toSec } from './planner.js';
import { SkiMap, esc, proj } from './map.js';
import { Group, COLORS } from './group.js';

const $ = s => document.querySelector(s);
const DIFF = { easy: 'blauw', novice: 'blauw', intermediate: 'rood', advanced: 'zwart', freeride: 'skiroute' };
const DCOL = { easy: 'var(--blue)', novice: 'var(--blue)', intermediate: 'var(--red)', advanced: 'var(--black)', freeride: '#e07a00' };
const RANK = { easy: 1, novice: 0, intermediate: 2, advanced: 3, freeride: 2 };
const km = (m, d = 1) => (m / 1000).toFixed(d).replace('.', ',');

// ---------- opslag (per toestel) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem('ski.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ski.' + k, JSON.stringify(v)); } catch { /* privémodus */ } },
};
const S = {
  me: store.get('me', { id: crypto.randomUUID?.() || String(Math.random()).slice(2), name: '', color: COLORS[0] }),
  done: new Set(store.get('done', [])),
  area: 'main',
  exc: store.get('exc', false),
  form: store.get('form', null),
  seed: 1,
};
store.set('me', S.me);

let net, P, bigMap, miniMap, plan = null, group;

// ---------- skigebieden ----------
const AREAS = { main: 'data/net.json', zauchensee: 'data/zauchensee.json', obertauern: 'data/obertauern.json' };
const cache = {};
const doneKey = id => id === 'main' ? 'done' : 'done.' + id;
async function setArea(id) {
  if (!cache[id]) { const n = await (await fetch(AREAS[id])).json(); cache[id] = { net: n, P: new Planner(n) }; }
  S.area = id; net = cache[id].net; P = cache[id].P;
  S.done = new Set(store.get(doneKey(id), []));
  plan = null; $('#result').innerHTML = '';
  const kmTot = Math.round(net.edges.filter(e => e.k === 'p' || e.k === 'r').reduce((a, e) => a + e.len, 0) / 1000);
  $('#status').textContent = `${net.name || 'Snow Space Salzburg'} · ${kmTot} km piste · ${net.huts.length} hutten · start ${net.base.name}`;
  $('#travel').hidden = !net.travel; $('#travel').textContent = net.travel ? 'Uitstapdag: ' + net.travel : '';
  if (bigMap) { $('#map').innerHTML = ''; bigMap = null; if (!$('#v-map').hidden) ensureBigMap(); }
  drawHuts?.(); renderProgress();
}
function initAreas() {
  const sync = () => {
    $('#areas').hidden = !S.exc; $('#exc').checked = S.exc;
    if (!S.exc && S.area !== 'main') { $('#a-main').checked = true; setArea('main'); }
  };
  $('#exc').onchange = e => { S.exc = e.target.checked; store.set('exc', S.exc); sync(); };
  document.querySelectorAll('input[name=area]').forEach(r => r.onchange = () => setArea(r.value));
  sync();
}
let drawHuts = null;

async function boot() {
  await setArea('main');
  restoreForm();
  group = new Group({ me: S.me, onChange: renderGroup });
  initTabs(); initAreas(); initPlan(); initGroup(); initHuts(); renderProgress();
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
function formVals() {
  return { mode: $('#m-day').checked ? 'day' : 'half', kmAM: +$('#kmAM').value, kmPM: +$('#kmPM').value, kmDay: +$('#kmDay').value,
    start: $('#start').value || '09:00', lunch: +$('#lunch').value, tempo: +$('#tempo').value };
}
function restoreForm() {
  const f = S.form; if (!f) return;
  $('#m-day').checked = f.mode === 'day'; $('#m-half').checked = f.mode !== 'day';
  for (const [id, k] of [['kmAM', 'kmAM'], ['kmPM', 'kmPM'], ['kmDay', 'kmDay'], ['start', 'start'], ['lunch', 'lunch'], ['tempo', 'tempo']]) if (f[k] != null) $('#' + id).value = f[k];
  toggleMode();
}
function toggleMode() { const day = $('#m-day').checked; $('#halfrow').hidden = day; $('#dayrow').hidden = !day; }
function initPlan() {
  document.querySelectorAll('input[name=mode]').forEach(r => r.onchange = toggleMode);
  $('#planform').onsubmit = e => { e.preventDefault(); S.seed = 1; runPlan(); };
  $('#again').onclick = () => { S.seed++; runPlan(); };
}
function runPlan() {
  const f = formVals(); S.form = f; store.set('form', f);
  P.tempo = f.tempo;
  const opts = { done: S.done, startTime: f.start, lunchMin: f.lunch, seed: S.seed };
  if (f.mode === 'day') opts.kmDay = f.kmDay; else Object.assign(opts, { kmAM: f.kmAM, kmPM: f.kmPM });
  $('#go').textContent = 'Bezig…';
  setTimeout(() => {              // UI eerst laten tekenen
    plan = P.planDay(opts);
    $('#go').textContent = 'Plan route';
    renderPlan(f);
  }, 20);
}
function legsToRows(legs) {      // afdalingen samenvoegen tot één blok tussen twee liften
  const rows = [];
  for (const l of legs) {
    if (l.k === 'l') { rows.push({ type: 'lift', t0: l.t0, name: l.name, len: l.len, liftType: l.t }); continue; }
    if (l.k === 'w') { rows.push({ type: 'walk', t0: l.t0, len: l.len }); continue; }
    let r = rows[rows.length - 1];
    if (!r || r.type !== 'run') { r = { type: 'run', t0: l.t0, len: 0, names: [], d: l.d }; rows.push(r); }
    r.len += l.len;
    if ((RANK[l.d] ?? 0) > (RANK[r.d] ?? 0)) r.d = l.d;
    if (l.len >= 150 && l.name !== 'piste' && !r.names.some(n => n.name === l.name)) r.names.push({ name: l.name, d: l.d });
  }
  return rows;
}
function rowHtml(r) {
  if (r.type === 'lift') return `<li><time>${fromSec(r.t0)}</time><i class="ic lift"></i><div><b>${esc(r.name)}</b><small>lift · ${km(r.len)} km</small></div></li>`;
  if (r.type === 'walk') return `<li><time>${fromSec(r.t0)}</time><i class="ic walk"></i><div><b>${r.len} m te voet</b><small>ski's af of schuiven</small></div></li>`;
  if (r.type === 'lunch') return `<li><time>${r.t}</time><i class="ic lunch"></i><div><b>Lunch: ${esc(r.hut.n)}</b><small>${r.hut.ele} m · ${r.min} min${r.hut.desc ? ' · ' + esc(r.hut.desc.slice(0, 90)) + '…' : ''}</small></div></li>`;
  const names = r.names.length ? r.names.map(n => `<span class="pill" style="box-shadow:inset 3px 0 0 ${DCOL[n.d]}">${esc(n.name)}</span>`).join('') : '<span class="pill">verbindingspiste</span>';
  return `<li><time>${fromSec(r.t0)}</time><i class="ic" style="background:${DCOL[r.d] || '#888'}"></i><div><b>Afdaling · ${km(r.len)} km</b><div>${names}</div></div></li>`;
}
function renderPlan(f) {
  const steps = [...plan.am.steps, ...plan.pm.steps];
  const S1 = P.summarize(plan.am.steps), S2 = P.summarize(plan.pm.steps), all = P.summarize(steps);
  const seen = new Set(), segs = P.net.segs;
  const newKm = steps.reduce((a, s) => { const [, , ei, len] = segs[s.si]; if ((net.edges[ei].k === 'p' || net.edges[ei].k === 'r') && !S.done.has(ei) && !seen.has(s.si)) { seen.add(s.si); return a + len; } return a; }, 0);
  const lunch = plan.lunch;
  const want = f.mode === 'day' ? f.kmDay : f.kmAM + f.kmPM;
  const end = fromSec(plan.pm.t1), late = plan.pm.t1 > toSec(net.lifts_close) - 900;
  const rows = [...legsToRows(S1.legs), ...(lunch ? [{ type: 'lunch', hut: lunch, t: fromSec(plan.am.t1), min: f.lunch }] : []), ...legsToRows(S2.legs)];
  const hutsOn = all.huts.filter(h => h.ele > 1000 || h.apres);
  $('#result').innerHTML = `
    <div class="stats">
      <div><b>${km(all.skiKm * 1000)} km</b><span>ski (${km(newKm)} km nieuw)</span></div>
      <div><b>${km(all.liftKm * 1000)} km</b><span>met de lift</span></div>
      <div><b>${all.walkM} m</b><span>te voet (${all.walks.length}×)</span></div>
      <div><b>${fromSec(plan.am.t0)}–${end}</b><span>terug aan ${S.area === 'main' ? 'starjet 1' : 'het startpunt'}</span></div>
    </div>
    ${Math.abs(all.skiKm - want) > 4 ? `<p class="warn">Gevraagd ${want} km, gepland ${km(all.skiKm * 1000)} km: met de liftsluiting om ${net.lifts_close} en de terugweg naar ${S.area === 'main' ? 'het hotel' : 'het startpunt'} past het niet precies.</p>` : ''}
    ${late ? `<p class="warn">Krap: jullie zijn pas om ${end} terug, kort voor de liften sluiten (${net.lifts_close}).</p>` : ''}
    <div class="mini"><svg id="mini" role="img" aria-label="Route op de kaart"></svg></div>
    <div class="btns"><button id="toMap">Open op grote kaart</button><button id="markDone">Gedaan: pistes afvinken</button></div>
    <h3 style="margin:16px 0 4px;font-size:22px">Dagverloop</h3>
    <ol class="tl">${rows.map(rowHtml).join('')}</ol>
    <h3 style="margin:16px 0 4px;font-size:22px">Hutten en bars onderweg</h3>
    <p class="hint">${hutsOn.map(h => `${esc(h.n)}${h.at ? ` (${h.at})` : ''}${h.apres ? ' · après-ski' : ''}`).join(' · ') || 'Geen'}</p>
    <p class="hint">Tijden zijn een schatting (tempo “${$('#tempo').selectedOptions[0].text}”, ±3 min wachten per lift). Liften: ${net.lifts_open}–${net.lifts_close}, check ter plaatse.</p>`;
  miniMap = new SkiMap($('#mini'), net, {});
  miniMap.showRoute(P.geometry(steps));
  $('#toMap').onclick = () => { show('map'); bigMap.showRoute(P.geometry(steps)); };
  $('#markDone').onclick = () => {
    plan.today.forEach(e => S.done.add(e)); store.set(doneKey(S.area), [...S.done]);
    $('#markDone').textContent = 'Afgevinkt ✓'; $('#markDone').disabled = true; renderProgress();
  };
}

// ---------- grote kaart ----------
function ensureBigMap() {
  if (bigMap) { bigMap.rescale(); return; }
  bigMap = new SkiMap($('#map'), net, { onPick });
  bigMap.showHuts(net.huts);
  const layers = store.get('layers', {});
  document.querySelectorAll('#legend [data-layer]').forEach(cb => {
    cb.checked = layers[cb.dataset.layer] !== false; bigMap.setLayer(cb.dataset.layer, cb.checked);
    cb.onchange = () => { layers[cb.dataset.layer] = cb.checked; store.set('layers', layers); bigMap.setLayer(cb.dataset.layer, cb.checked); };
  });
  renderGroup();
  $('#zin').onclick = () => bigMap.zoom(.7); $('#zout').onclick = () => bigMap.zoom(1 / .7);
  $('#zall').onclick = () => { bigMap.showRoute([], { dim: false, fitTo: false }); bigMap.fitAll(); };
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
  bigMap.showRoute(P.geometry(r.steps));
  const s = P.summarize(r.steps), rows = legsToRows(s.legs);
  const lifts = rows.filter(x => x.type === 'lift').map(x => esc(x.name)).join(' → ');
  sheet(`<h3>Naar ${esc(label)}</h3><p>±${r.minutes} min · ${km(s.skiKm * 1000)} km ski · ${km(s.liftKm * 1000)} km lift · ${s.walkM} m te voet</p>
    <p class="hint">${lifts ? 'Liften: ' + lifts : 'Alleen afdalen'}${from.gps ? '' : ' · start: hotel (geen GPS-positie)'}</p>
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
    const e = net.edges[net.segs[+d.seg][2]];
    sheet(`<h3>${esc(e.n || (e.k === 'l' ? 'Lift' : 'Piste'))}</h3><p class="hint">${e.k === 'l' ? 'lift' : DIFF[e.d] || ''} · ${km(e.len)} km${e.k !== 'l' && S.done.has(net.segs[+d.seg][2]) ? ' · al gedaan' : ''}</p><div class="btns"><button id="sclose">Sluiten</button></div>`);
  } else $('#sheet').hidden = true;
}

// ---------- groep ----------
function initGroup() {
  $('#mycolor').innerHTML = COLORS.map((c, i) => `<option value="${c}" ${c === S.me.color ? 'selected' : ''}>Kleur ${i + 1}</option>`).join('');
  $('#mycolor').style.boxShadow = `inset 6px 0 0 ${S.me.color}`;
  $('#myname').value = S.me.name;
  $('#myname').oninput = e => { S.me.name = e.target.value.trim(); store.set('me', S.me); };
  $('#mycolor').onchange = e => { S.me.color = e.target.value; e.target.style.boxShadow = `inset 6px 0 0 ${S.me.color}`; store.set('me', S.me); };
  $('#share').onclick = () => {
    if (!S.me.name) { $('#sharehint').textContent = 'Vul eerst je naam in.'; $('#myname').focus(); return; }
    if (group.watch != null) { group.stop(); $('#share').textContent = 'Positie delen'; renderGroup(); return; }
    const ok = group.start();
    $('#share').textContent = ok ? 'Stop met delen' : 'Positie delen';
    renderGroup();
  };
  renderGroup();
}
function renderGroup() {
  if (!group) return;
  const list = group.list();
  let hint = 'Groepsdelen is nog niet gekoppeld: je ziet nu alleen je eigen positie. Zodra de gedeelde server er is, verschijnen hier alle 8, met een update om de 30 seconden.';
  if (!group.available) hint = 'Dit toestel of deze weergave geeft geen locatie door. Open de app via de eigen link in Safari of Chrome.';
  if (group.error) hint = 'Locatie geweigerd of niet beschikbaar: ' + group.error;
  $('#sharehint').textContent = hint;
  $('#people').innerHTML = `<div class="card plist"><h2>Wie is waar</h2>${list.length ? list.map(p => `<div class="p"><i class="sw" style="background:${p.color}"></i><div><b>${esc(p.name)}${p.me ? ' (jij)' : ''}</b><small>${p.ago < 1 ? 'net nu' : p.ago + ' min geleden'} · ±${p.acc} m</small></div>${p.me ? '' : `<button data-ski="${p.id}">Ski naar</button>`}</div>`).join('') : '<p class="hint">Nog niemand deelt een positie.</p>'}</div>`;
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
  if (!net) return;
  const per = net.sectors.map(() => ({ tot: 0, done: 0 }));
  let tot = 0, done = 0;
  net.edges.forEach((e, i) => { if (e.k !== 'p' && e.k !== 'r') return; tot += e.len; if (S.done.has(i)) done += e.len; if (e.s != null) { per[e.s].tot += e.len; if (S.done.has(i)) per[e.s].done += e.len; } });
  $('#progress').innerHTML = `<div class="card"><h2>${km(done, 0)} van ${km(tot, 0)} km gedaan</h2><div class="bar"><i style="width:${done / tot * 100}%"></i></div>
    ${per.map((p, i) => `<b>${esc(net.sectors[i])}</b> <span class="hint">${km(p.done)} / ${km(p.tot)} km</span><div class="bar"><i style="width:${p.tot ? p.done / p.tot * 100 : 0}%"></i></div>`).join('')}
    <p class="hint">Afgevinkte pistes worden bewaard op dit toestel. Zodra de groepsserver er is, delen jullie één gezamenlijke lijst.</p>
    <div class="btns"><button id="reset">Alles wissen</button></div></div>`;
  $('#reset').onclick = () => { if ($('#reset').dataset.sure) { S.done.clear(); store.set(doneKey(S.area), []); renderProgress(); } else { $('#reset').dataset.sure = 1; $('#reset').textContent = 'Zeker? Tik nogmaals'; } };
}

boot().catch(e => { $('#status').textContent = 'Fout bij laden: ' + e.message; });
