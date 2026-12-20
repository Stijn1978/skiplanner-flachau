// Offline pistekaart in SVG, in de stijl van een pistekaart: reliëf met hoogtelijnen, bergtoppen,
// dorpen, pistes met nummers, liften met namen en horeca met pictogrammen. Pan, pinch-zoom, lagen.
// Teksten en pictogrammen blijven even groot op het scherm (CSS-variabele --s), en tonen meer
// detail naarmate je inzoomt (data-z = far | mid | near).
const NS = 'http://www.w3.org/2000/svg';
const COL = { easy: 'var(--blue)', novice: 'var(--blue)', intermediate: 'var(--red)', advanced: 'var(--black)', freeride: '#e07a00', unknown: '#888' };
const LAT0 = 47.33, COS = Math.cos(LAT0 * Math.PI / 180);
export const proj = (lat, lon) => [(lon - 13.3) * COS * 1000, (LAT0 - lat) * 1000];
const M_PER_UNIT = 111.2;

// pictogrammen (in een vak van ±5 px), wit op een gekleurd rondje
export const ICON = {
  rest: '<path d="M-3.6-4v2.6c0 .8.5 1.3 1.1 1.3s1.1-.5 1.1-1.3V-4M-2.5-4v8M1.6 4v-8c1.5.6 2.2 2.4 1.7 4.4H1.6"/>',
  bar: '<path d="M-3.4-2.6h4.6v6.4h-4.6zM1.2-1.4h1a1.4 1.4 0 0 1 1.4 1.4v1a1.4 1.4 0 0 1-1.4 1.4h-1M-3.4-2.6c0-1.4 1-1.6 1.6-1.2.4-.6 1.6-.6 2 0 .6-.3 1.2.1 1 1.2"/>',
  park: '<path d="M0-4.8l1.5 3 3.3.5-2.4 2.3.6 3.3L0 2.7l-3 1.6.6-3.3-2.4-2.3 3.3-.5z" class="f"/>',
  sled: '<path d="M-4.6 1.8h7.6a1.8 1.8 0 0 0 1.8-1.8M-3.2-1.6v3.4M2.2-1.6v3.4M-4-1.6h7"/>',
  speed: '<circle cx="0" cy="1" r="3.7"/><path d="M0 1V-1.3M-1.2-4.3h2.4M0-4.3v1.6M2.9-2.4l.9-.9"/>',
  race: '<path d="M-3 4.6V-4.6M-3-4.2h6.4L2-2.1l1.4 2.1H-3"/>',
  apres: '<path d="M-1.6 3.2V-3.4l4.4-1.2v6.4"/><circle cx="-3" cy="3.2" r="1.5" class="f"/><circle cx="1.4" cy="1.8" r="1.5" class="f"/>',
};
// drie soorten horeca: restaurant/hut, bar (ook café), après-ski bar
export const hutKind = h => h.apres ? 'apres' : (h.c === 'bar' || h.c === 'club' || h.c === 'cafe') ? 'bar' : 'rest';
export const SPECIAL_STYLE = { park: ['#7c3aed', 'Funpark / snowpark'], sled: ['#0f766e', 'Rodelbaan'], speed: ['#475569', 'Snelheidsmeting'], race: ['#1f2937', 'Wedstrijdpiste'] };
export const HUT_STYLE = { rest: ['#e8890c', 'rest', 'Restaurant / hut'], bar: ['#168a9c', 'bar', 'Bar'], apres: ['#d6246e', 'apres', 'Après-ski bar'] };

export class SkiMap {
  constructor(svg, net, { onPick } = {}) {
    this.svg = svg; this.net = net; this.onPick = onPick;
    this.layers = {};
    svg._map?.destroy();          // oude kaart op dezelfde svg (ander gebied) opruimen
    svg._map = this;
    svg.innerHTML = '';
    this.boxes = {}; this.pending = [];
    for (const k of ['relief', 'terrain', 'base', 'refs', 'fun', 'route', 'huts', 'people']) {
      const g = document.createElementNS(NS, 'g'); g.id = 'l-' + k; svg.append(g); this.layers[k] = g;
    }
    this.drawRelief();
    this.drawBase();
    this.drawSpecials();
    this.bind();
  }
  path(pts) { return pts.map((p, i) => { const [x, y] = proj(p[0], p[1]); return (i ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2); }).join(''); }
  // label/pictogram op een vaste plek, op schermformaat geschaald
  // box (optioneel) = plaats van het label in schermpixels t.o.v. het ankerpunt, voor het ontwarren:
  //   { b: [x0, y0, x1, y1], pr: prioriteit (laag = eerst), z: 0|1|2 minimaal zoomniveau,
  //     always: altijd tonen (wel obstakel), layer: laagnaam, name: box van de naam (hutten) }
  mark(lat, lon, inner, cls = '', attrs = '', rot = 0, box = null) {
    const [x, y] = proj(lat, lon);
    if (box) { this.pending.push({ x, y, ...box }); attrs += ` data-b="${this.pending.length - 1}"`; }
    return `<g class="${cls}" transform="translate(${x.toFixed(2)} ${y.toFixed(2)})${rot ? ` rotate(${rot.toFixed(1)})` : ''}" ${attrs}><g class="sc">${inner}</g></g>`;
  }
  drawRelief() {
    const r = this.net.relief;
    if (r) {
      const [x0, y0] = proj(r.n, r.w), [x1, y1] = proj(r.s, r.e);
      this.layers.relief.innerHTML = `<image href="data/${r.img}" x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" preserveAspectRatio="none"/>`;
    }
    const labels = [...(this.net.labels || [])].sort((a, b) => (a.k === 'peak') - (b.k === 'peak') || b.ele - a.ele);
    this.setLayerHtml('terrain', labels.map((l, i) => {
      if (l.k === 'peak') { const w = Math.max(l.n.length * 6.2, 34) / 2;
        return this.mark(l.lat, l.lon, `<path d="M0-5L5 3H-5z" class="peak"/><text y="15" class="t-peak">${esc(l.n)}</text><text y="26" class="t-ele">${l.ele} m</text>`, 'lab peakl', '', 0,
          { b: [-w, -6, w, 29], pr: 20 + i, z: 0, layer: 'relief' }); }
      const w = l.n.length * 5.4 + 4, minor = l.k === 'hamlet';
      return this.mark(l.lat, l.lon, `<text class="t-place">${esc(l.n)}</text>`, 'lab placel' + (minor ? ' minor' : ''), '', 0,
        { b: [-w, -12, w, 4], pr: (minor ? 15 : 10) + i * .01, z: minor ? 1 : 0, layer: 'relief' });
    }).join(''));
  }
  drawBase() {
    const { nodes, segs, edges } = this.net, b = [1e9, 1e9, -1e9, -1e9];
    const order = { easy: 0, novice: 0, unknown: 0, freeride: 1, intermediate: 2, advanced: 3 };
    const items = segs.map((s, i) => ({ s, e: edges[s[2]], i })).filter(x => x.e.k !== 'w')
      .sort((a, b) => (a.e.k === 'l') - (b.e.k === 'l') || (order[a.e.d] ?? 0) - (order[b.e.d] ?? 0));
    let html = '', casing = '';
    for (const { s, e, i } of items) {
      const pts = s[5].map(n => nodes[n]);
      pts.forEach(([la, lo]) => { const [x, y] = proj(la, lo); b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); });
      const d = this.path(pts);
      if (e.k === 'l') {
        casing += `<path d="${d}" class="liftcase"/>`;
        html += `<path d="${d}" class="b lift" data-seg="${i}"/>`;
      } else {
        html += `<path d="${d}" stroke="${COL[e.d] || '#888'}" class="b piste${e.k === 'r' ? ' route' : ''}" data-seg="${i}" data-e="${s[2]}"/>`;
      }
    }
    this.layers.base.innerHTML = casing + html;
    this.bounds = b;
    this.drawRefs();
    this.fit(b);
  }
  // pistenummers en liftnamen (met dal- en bergstation)
  drawRefs() {
    const { nodes, segs, edges } = this.net;
    const longest = new Map();   // edge -> langste stuk
    segs.forEach(s => { const cur = longest.get(s[2]); if (!cur || s[3] > cur[3]) longest.set(s[2], s); });
    const placed = [], out = [];
    const near = (x, y, key, m) => placed.some(p => p.key === key && Math.hypot(p.x - x, p.y - y) * M_PER_UNIT < m);
    // pistes: één label per nummer per 700 m, langste stukken eerst
    const pistes = [...longest.entries()].filter(([ei]) => edges[ei].k !== 'l' && edges[ei].r)
      .sort((a, b) => b[1][3] - a[1][3]);
    for (const [ei, s] of pistes) {
      const e = edges[ei], path = s[5], [la, lo] = nodes[path[path.length >> 1]], [x, y] = proj(la, lo);
      if (s[3] < 120 || near(x, y, 'p' + e.r, 700)) continue;
      placed.push({ x, y, key: 'p' + e.r });
      const w = 7 + 5.6 * String(e.r).length;
      out.push(this.mark(la, lo, `<rect x="${-w / 2}" y="-7.5" width="${w}" height="15" rx="7.5" class="refbg ${e.d || ''}"/><text class="t-ref ${e.d || ''}" y="4.2">${esc(e.r)}</text>`, 'lab ref', `data-seg="${segs.indexOf(s)}"`, 0,
        { b: [-w / 2 - 1, -8.5, w / 2 + 1, 8.5], pr: 100 - Math.min(s[3], 3000) / 100, z: 1, layer: 'refs' }));
    }
    // liften: naam langs de kabel, stations als blokjes
    for (const [ei, s] of longest) {
      const e = edges[ei]; if (e.k !== 'l') continue;
      const path = s[5], a = nodes[path[0]], z = nodes[path[path.length - 1]];
      const [x0, y0] = proj(a[0], a[1]), [x1, y1] = proj(z[0], z[1]);
      let ang = Math.atan2(y1 - y0, x1 - x0) * 180 / Math.PI; if (ang > 90) ang -= 180; if (ang < -90) ang += 180;
      const m = nodes[path[path.length >> 1]], len = Math.hypot(x1 - x0, y1 - y0) * M_PER_UNIT;
      out.push(this.mark(a[0], a[1], '<rect x="-3" y="-3" width="6" height="6" class="station"/>', 'stn'));
      out.push(this.mark(z[0], z[1], '<rect x="-3" y="-3" width="6" height="6" class="station"/>', 'stn'));
      if (e.n && len > 350) {
        // gedraaide tekst (boven de kabel) als een rij kleine vakjes langs de tekst
        const r = ang * Math.PI / 180, hw = e.n.length * 2.8 + 2, cx = 9 * Math.sin(r), cy = -9 * Math.cos(r), parts = [];
        for (let t = -hw + 6; t <= hw - 6 + .1; t += Math.max((2 * hw - 12) / Math.ceil((2 * hw - 12) / 12), 1)) {
          const px = cx + t * Math.cos(r), py = cy + t * Math.sin(r); parts.push([px - 6, py - 6, px + 6, py + 6]);
        }
        out.push(this.mark(m[0], m[1], `<text class="t-lift" y="-5">${esc(e.n)}</text>`, 'lab liftname', '', ang,
          { b: parts, pr: 50 - len / 100, z: 1, layer: 'refs', len, need: 2 * hw + 16 }));
      }
    }
    const [hx, hy] = [this.net.base.lat, this.net.base.lon];
    const bname = this.net.base.name.split(' (')[0];
    out.push(this.mark(hx, hy, `<circle r="8" class="hotel"/><path d="M-3.5 3.5V-1L0-4l3.5 3v4.5z" fill="#fff"/><text x="12" y="4" class="t-hotel">${esc(bname)}</text>`, 'base', '', 0,
      { b: [-9, -9, 14 + bname.length * 6.6, 9], pr: 0, z: 0, always: true }));
    this.setLayerHtml('refs', out.join(''));
  }
  // funparks, rodelbanen, snelheidsmeting, wedstrijdpistes
  drawSpecials() {
    this.setLayerHtml('fun', (this.net.specials || []).map((x, i) => {
      const [col] = SPECIAL_STYLE[x.k] || ['#555'];
      return this.mark(x.lat, x.lon, `<rect x="-8" y="-8" width="16" height="16" rx="4" fill="${col}" class="hutdot"/><g class="ico">${ICON[x.k] || ''}</g><text x="12" y="4" class="t-hut t-fun">${esc(x.n)}</text>`,
        `hutm k-fun`, `data-special="${i}"`, 0, { b: [-9, -9, 9, 9], pr: 2, z: 0, always: true, layer: 'fun', name: [11, -9, 14 + x.n.length * 6.3, 7] });
    }).join(''));
  }
  // info(i) → { v: bezocht, avg: gemiddelde sterren, bad: 1–2 sterren }
  showHuts(huts, info = () => ({})) {
    this.setLayerHtml('huts', huts.map((h, i) => {
      const k = hutKind(h), [col, ic] = HUT_STYLE[k], f = info(i) || {};
      const stars = f.avg ? ` ★${f.avg.toFixed(1).replace('.0', '').replace('.', ',')}` : '';
      const badge = f.v ? '<g class="visited"><circle cx="6.5" cy="-6.5" r="4.6"/><path d="M4.4-6.6l1.5 1.5 2.7-2.9"/></g>' : '';
      const label = h.n + stars;
      return this.mark(h.lat, h.lon, `<circle r="7.5" fill="${col}" class="hutdot"/><g class="ico">${ICON[ic]}</g>${badge}<text x="11" y="4" class="t-hut">${esc(h.n)}${stars ? `<tspan class="t-star">${stars}</tspan>` : ''}</text>`, `hutm k-${k}${f.bad ? ' bad' : ''}`, `data-hut="${i}"`, 0,
        { b: [-8.5, -8.5, 8.5, 8.5], pr: 1, z: 0, always: true, layer: k, name: [10, -9, 13 + label.length * 6.3, 7] });
    }).join(''));
    this.rescale();
  }
  showRoute(geom, { dim = true, fitTo = true } = {}) {
    this.svg.classList.toggle('dim', dim && geom.length > 0);
    const b = [1e9, 1e9, -1e9, -1e9];
    // eerst alle witte randen, dan de gekleurde lijnen (anders onderbreken de randen de route)
    let casing = '', lines = '';
    for (const g of geom) {
      g.pts.forEach(([la, lo]) => { const [x, y] = proj(la, lo); b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); });
      const c = g.k === 'l' ? 'var(--ink)' : g.k === 'w' ? '#8a5cf6' : COL[g.d] || '#888', d = this.path(g.pts);
      casing += `<path d="${d}" stroke="var(--bg)" stroke-width="7" fill="none" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>`;
      lines += `<path d="${d}" class="rt" stroke="${c}" stroke-width="${g.k === 'l' ? 2.5 : 4}" fill="none" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"${g.k === 'l' || g.k === 'w' ? ' stroke-dasharray="6 4"' : ''}/>`;
    }
    this.layers.route.innerHTML = casing + lines;
    this.routeLines = [...this.layers.route.querySelectorAll('path.rt')];
    this.progress = -1;
    if (fitTo && geom.length) this.fit(b, 0.12);
  }
  showPeople(list) {      // [{name, lat, lon, me, color, stale, heading}]
    // jezelf bovenaan tekenen
    const sorted = [...list].sort((a, b) => a.me - b.me);
    this.layers.people.innerHTML = sorted.map(p => this.mark(p.lat, p.lon,
      personIcon(p.color, { me: p.me, heading: p.heading }) +
      `<text x="${p.me ? 22 : 16}" y="5" class="t-person${p.me ? ' me' : ''}">${p.me ? 'Jij bent hier' : esc(p.name)}</text>`,
      `person${p.stale ? ' stale' : ''}${p.me ? ' isme' : ''}`, `data-person="${p.id}"`)).join('');
    this.rescale();
  }
  // gedane pistes in het groen (Set van edge-indexen)
  showDone(done) {
    this.layers.base.querySelectorAll('path.piste').forEach(p => p.classList.toggle('done', done.has(+p.dataset.e)));
  }
  // zon en schaduw: masks = bitmasker per segment, k = tijdslot (null = uit)
  showSun(masks, k) {
    this.svg.classList.toggle('sunmode', k != null);
    this.layers.base.querySelectorAll('path.piste').forEach(p => {
      const on = k != null && masks ? (masks[+p.dataset.seg] >> k) & 1 : null;
      p.classList.toggle('sun', on === 1); p.classList.toggle('shade', on === 0);
    });
  }
  // route volgen: stukken tot en met index k zijn afgelegd (groen)
  setProgress(k) {
    if (!this.routeLines || k === this.progress) return;
    this.progress = k;
    this.routeLines.forEach((p, i) => p.classList.toggle('passed', i <= k));
  }
  // lagen aan/uit: 'rest' | 'apres' | 'cafe' | 'refs' | 'relief'
  setLayer(name, on) { this.svg.classList.toggle('no-' + name, !on); this.declutter(true); }
  setLayerHtml(name, html) {
    this.layers[name].innerHTML = html;
    this.boxes[name] = [...this.layers[name].querySelectorAll('[data-b]')].map(el => ({ el, ...this.pending[+el.dataset.b] }));
    this.pending = [];
    this.declutter(true);
  }
  // labels die elkaar overlappen verbergen; belangrijkste eerst (pictogrammen staan altijd)
  declutter(force = false) {
    if (!this.view) return;
    const s = this.view[2] / (this.svg.clientWidth || 400);
    if (!force && this.lastS && Math.abs(s / this.lastS - 1) < .04) return;
    this.lastS = s;
    const lvl = { far: 0, mid: 1, near: 2 }[this.svg.dataset.z] ?? 0, far = lvl === 0;
    const all = [];
    for (const list of Object.values(this.boxes)) for (const it of list) {
      if (it.layer && this.svg.classList.contains('no-' + it.layer)) continue;
      all.push({ it, b: far && it.name ? it.b.map(v => v * .6) : it.b, pr: it.pr, always: !!it.always });
      // (b kan ook een lijst van vakjes zijn: gedraaide liftnamen)
      if (it.name) all.push({ it, b: it.name, pr: 300, always: false, nameOf: true, z: 2 });
    }
    all.sort((a, b) => b.always - a.always || a.pr - b.pr);
    const G = 48, grid = new Map();
    const cells = (b, f) => { for (let gx = Math.floor(b[0] / G); gx <= Math.floor(b[2] / G); gx++) for (let gy = Math.floor(b[1] / G); gy <= Math.floor(b[3] / G); gy++) f(gx + ',' + gy); };
    for (const a of all) {
      const sx = (a.it.x - this.view[0]) / s, sy = (a.it.y - this.view[1]) / s;
      const bs = (Array.isArray(a.b[0]) ? a.b : [a.b]).map(q => [sx + q[0], sy + q[1], sx + q[2], sy + q[3]]);
      let ok = lvl >= (a.z ?? a.it.z ?? 0) && (!a.it.need || a.it.len / (s * M_PER_UNIT) >= a.it.need);  // liftnaam past langs de kabel
      if (ok && !a.always) for (const b of bs) cells(b, k => { if (ok) for (const o of grid.get(k) || []) if (o[0] < b[2] && o[2] > b[0] && o[1] < b[3] && o[3] > b[1]) { ok = false; break; } });
      a.it.el.classList.toggle(a.nameOf ? 'nolab' : 'hid', !ok);
      if (ok) for (const b of bs) cells(b, k => { if (!grid.has(k)) grid.set(k, []); grid.get(k).push(b); });
    }
  }
  // ----- view -----
  setView(v) { this.view = v; this.svg.setAttribute('viewBox', v.join(' ')); this.rescale(); }
  rescale() {
    if (!this.view) return;
    const s = this.view[2] / (this.svg.clientWidth || 400), mpx = s * M_PER_UNIT;
    this.svg.style.setProperty('--s', s);
    const z = mpx > 32 ? 'far' : mpx > 11 ? 'mid' : 'near';
    if (this.svg.dataset.z !== z) { this.svg.dataset.z = z; this.declutter(true); } else this.declutter();
  }
  fit(b, pad = 0.06) {
    const w = this.svg.clientWidth || 400, h = this.svg.clientHeight || 400;
    let bw = Math.max(b[2] - b[0], 2) * (1 + 2 * pad), bh = Math.max(b[3] - b[1], 2) * (1 + 2 * pad);
    if (bw / bh < w / h) bw = bh * w / h; else bh = bw * h / w;
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    this.setView([cx - bw / 2, cy - bh / 2, bw, bh]);
  }
  fitAll() { this.fit(this.bounds); }
  center(lat, lon, size = 6) { const [x, y] = proj(lat, lon); this.fit([x - size, y - size, x + size, y + size], 0); }
  zoom(f, cx, cy) {
    const [x, y, w, h] = this.view; cx ??= x + w / 2; cy ??= y + h / 2;
    const minW = 4 * (this.svg.clientWidth || 400) / M_PER_UNIT;              // max ±4 m per pixel
    const maxW = (this.bounds[2] - this.bounds[0]) * 3;
    f = Math.min(Math.max(f, minW / w), maxW / w);
    this.setView([cx - (cx - x) * f, cy - (cy - y) * f, w * f, h * f]);
  }
  destroy() { this.ac.abort(); this.ro.disconnect(); }
  bind() {
    const svg = this.svg, ptr = new Map(); let moved = 0;
    this.ac = new AbortController(); const signal = this.ac.signal;
    const toSvg = (cx, cy) => { const r = svg.getBoundingClientRect(); return [this.view[0] + (cx - r.left) / r.width * this.view[2], this.view[1] + (cy - r.top) / r.height * this.view[3]]; };
    svg.addEventListener('wheel', e => { e.preventDefault(); const [x, y] = toSvg(e.clientX, e.clientY); this.zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, x, y); }, { passive: false, signal });
    svg.addEventListener('dblclick', e => { const [x, y] = toSvg(e.clientX, e.clientY); this.zoom(0.5, x, y); }, { signal });
    svg.addEventListener('pointerdown', e => { svg.setPointerCapture(e.pointerId); ptr.set(e.pointerId, [e.clientX, e.clientY]); moved = 0; }, { signal });
    svg.addEventListener('pointermove', e => {
      if (!ptr.has(e.pointerId)) return;
      const p = ptr.get(e.pointerId), r = svg.getBoundingClientRect();
      if (ptr.size === 1) {
        moved += Math.abs(e.clientX - p[0]) + Math.abs(e.clientY - p[1]);
        this.setView([this.view[0] - (e.clientX - p[0]) / r.width * this.view[2], this.view[1] - (e.clientY - p[1]) / r.height * this.view[3], this.view[2], this.view[3]]);
      } else if (ptr.size === 2) {
        const o = [...ptr.entries()].find(([k]) => k !== e.pointerId)[1];
        const d0 = Math.hypot(p[0] - o[0], p[1] - o[1]), d1 = Math.hypot(e.clientX - o[0], e.clientY - o[1]);
        if (d0 > 0 && d1 > 0) { const [x, y] = toSvg((e.clientX + o[0]) / 2, (e.clientY + o[1]) / 2); this.zoom(d0 / d1, x, y); }
        moved = 99;
      }
      ptr.set(e.pointerId, [e.clientX, e.clientY]);
    }, { signal });
    const end = e => {
      ptr.delete(e.pointerId);
      if (e.type !== 'pointerup' || moved >= 6 || !this.onPick) return;
      // pointer capture maakt e.target de svg: zoek wat er echt onder de vinger ligt
      const t = document.elementFromPoint(e.clientX, e.clientY);
      this.onPick(t?.closest?.('[data-hut],[data-person],[data-special],[data-seg]')?.dataset || {});
    };
    svg.addEventListener('pointerup', end, { signal }); svg.addEventListener('pointercancel', end, { signal });
    this.ro = new ResizeObserver(() => this.view && this.rescale()); this.ro.observe(svg);
  }
}
// bierglas in de kleur van de persoon; jezelf groter, met pulserende ring en een pijl in je richting
export function personIcon(color, { me = false, heading = null } = {}) {
  const k = me ? 1.35 : 1;
  const arrow = me && heading != null ? `<g transform="rotate(${Math.round(heading)})"><path d="M0-32L9-18H-9z" fill="${color}" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></g>` : '';
  return `${me ? `<circle r="17" fill="${color}" class="halo"/><circle r="17" fill="none" stroke="${color}" stroke-width="2" opacity=".6"/>` : ''}${arrow}
    <g transform="scale(${k})">
      <circle r="11" fill="#fff" class="pbg"/>
      <path d="M4-3.5h2.2a2.3 2.3 0 0 1 2.3 2.3v2.8a2.3 2.3 0 0 1-2.3 2.3H4" fill="none" stroke="${color}" stroke-width="2.2"/>
      <path d="M-6.5-4.5h10.5v11a2 2 0 0 1-2 2h-6.5a2 2 0 0 1-2-2z" fill="${color}"/>
      <path d="M-3.5-1.5v6.5M-.3-1.5v6.5" stroke="#fff" stroke-width="1.1" stroke-linecap="round" opacity=".7"/>
      <path d="M-7.3-4.2a2.6 2.6 0 0 1 2.4-3.4 2.8 2.8 0 0 1 4.5-1.1 2.8 2.8 0 0 1 4.6.9 2.3 2.3 0 0 1 .7 3.6z" fill="#fff" stroke="${color}" stroke-width="1.1"/>
    </g>`;
}
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
