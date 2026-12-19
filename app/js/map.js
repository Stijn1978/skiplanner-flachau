// Eenvoudige offline pistekaart in SVG (geen kaarttegels nodig). Pan, pinch-zoom, lagen.
const NS = 'http://www.w3.org/2000/svg';
const COL = { easy: 'var(--blue)', novice: 'var(--blue)', intermediate: 'var(--red)', advanced: 'var(--black)', freeride: '#e07a00', unknown: '#888' };
const LAT0 = 47.33, COS = Math.cos(LAT0 * Math.PI / 180);
export const proj = (lat, lon) => [(lon - 13.3) * COS * 1000, (LAT0 - lat) * 1000];

export class SkiMap {
  constructor(svg, net, { onPick } = {}) {
    this.svg = svg; this.net = net; this.onPick = onPick;
    this.layers = {};
    for (const k of ['base', 'route', 'huts', 'people']) { const g = document.createElementNS(NS, 'g'); g.id = 'l-' + k; svg.append(g); this.layers[k] = g; }
    this.drawBase();
    this.bind();
  }
  path(pts) { return pts.map((p, i) => { const [x, y] = proj(p[0], p[1]); return (i ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2); }).join(''); }
  drawBase() {
    const { nodes, segs, edges } = this.net, b = [1e9, 1e9, -1e9, -1e9];
    const order = { easy: 0, novice: 0, unknown: 0, freeride: 1, intermediate: 2, advanced: 3 };
    const items = segs.map((s, i) => ({ s, e: edges[s[2]], i })).filter(x => x.e.k !== 'w')
      .sort((a, b) => (a.e.k === 'l') - (b.e.k === 'l') || (order[a.e.d] ?? 0) - (order[b.e.d] ?? 0));
    this.layers.base.innerHTML = items.map(({ s, e, i }) => {
      const pts = s[5].map(n => nodes[n]);
      pts.forEach(([la, lo]) => { const [x, y] = proj(la, lo); b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); });
      const st = e.k === 'l' ? 'stroke="var(--lift)" stroke-width="1.4"' : `stroke="${COL[e.d] || '#888'}" stroke-width="2"${e.k === 'r' ? ' stroke-dasharray="4 3"' : ''}`;
      return `<path d="${this.path(pts)}" ${st} fill="none" vector-effect="non-scaling-stroke" stroke-linecap="round" data-seg="${i}" class="b"/>`;
    }).join('');
    const [hx, hy] = proj(this.net.base.lat, this.net.base.lon);
    this.layers.base.insertAdjacentHTML('beforeend', `<circle cx="${hx}" cy="${hy}" r="7" class="dot hotel" fill="var(--acc)" stroke="var(--bg)" stroke-width="3" vector-effect="non-scaling-stroke"/>`);
    this.bounds = b;
    this.fit(b);
  }
  showHuts(huts) {
    this.layers.huts.innerHTML = huts.map((h, i) => { const [x, y] = proj(h.lat, h.lon); return `<circle cx="${x}" cy="${y}" r="4.5" class="dot" fill="var(--hut)" stroke="var(--bg)" stroke-width="1.5" vector-effect="non-scaling-stroke" data-hut="${i}"/>`; }).join('');
    this.rescale();
  }
  showRoute(geom, { dim = true, fitTo = true } = {}) {
    this.svg.classList.toggle('dim', dim && geom.length > 0);
    const b = [1e9, 1e9, -1e9, -1e9];
    this.layers.route.innerHTML = geom.map(g => {
      g.pts.forEach(([la, lo]) => { const [x, y] = proj(la, lo); b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); });
      const c = g.k === 'l' ? 'var(--ink)' : g.k === 'w' ? '#8a5cf6' : COL[g.d] || '#888';
      return `<path d="${this.path(g.pts)}" stroke="var(--bg)" stroke-width="7" fill="none" vector-effect="non-scaling-stroke" stroke-linecap="round"/>` +
        `<path d="${this.path(g.pts)}" stroke="${c}" stroke-width="${g.k === 'l' ? 2.5 : 4}" fill="none" vector-effect="non-scaling-stroke" stroke-linecap="round"${g.k === 'l' || g.k === 'w' ? ' stroke-dasharray="6 4"' : ''}/>`;
    }).join('');
    if (fitTo && geom.length) this.fit(b, 0.12);
  }
  showPeople(list) {      // [{name, lat, lon, me, color, stale}]
    this.layers.people.innerHTML = list.map(p => {
      const [x, y] = proj(p.lat, p.lon);
      return `<g class="person${p.stale ? ' stale' : ''}" data-person="${p.id}"><circle cx="${x}" cy="${y}" r="9" class="dot" fill="${p.color}" stroke="var(--bg)" stroke-width="3" vector-effect="non-scaling-stroke"/>` +
        `<text x="${x}" y="${y}" class="lbl" fill="var(--ink)" stroke="var(--bg)" stroke-width="3" paint-order="stroke">${esc(p.name)}</text></g>`;
    }).join('');
    this.rescale();
  }
  // ----- view -----
  setView(v) { this.view = v; this.svg.setAttribute('viewBox', v.join(' ')); this.rescale(); }
  rescale() {
    if (!this.view) return;
    const s = this.view[2] / (this.svg.clientWidth || 400);
    this.svg.querySelectorAll('circle.dot').forEach(c => c.setAttribute('r', (c.classList.contains('hotel') ? 7 : c.closest('.person') ? 9 : 4.5) * s));
    this.svg.querySelectorAll('text.lbl').forEach(t => { t.setAttribute('font-size', 13 * s); t.setAttribute('dx', 12 * s); t.setAttribute('dy', 4 * s); t.setAttribute('stroke-width', 3 * s); });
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
  zoom(f, cx, cy) { const [x, y, w, h] = this.view; cx ??= x + w / 2; cy ??= y + h / 2; this.setView([cx - (cx - x) * f, cy - (cy - y) * f, w * f, h * f]); }
  bind() {
    const svg = this.svg, ptr = new Map(); let moved = 0;
    const toSvg = (cx, cy) => { const r = svg.getBoundingClientRect(); return [this.view[0] + (cx - r.left) / r.width * this.view[2], this.view[1] + (cy - r.top) / r.height * this.view[3]]; };
    svg.addEventListener('wheel', e => { e.preventDefault(); const [x, y] = toSvg(e.clientX, e.clientY); this.zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, x, y); }, { passive: false });
    svg.addEventListener('pointerdown', e => { svg.setPointerCapture(e.pointerId); ptr.set(e.pointerId, [e.clientX, e.clientY]); moved = 0; });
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
    });
    const end = e => { const t = e.target; ptr.delete(e.pointerId); if (e.type === 'pointerup' && moved < 6 && this.onPick) this.onPick(t.closest('[data-hut],[data-person],[data-seg]')?.dataset || {}); };
    svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end);
    new ResizeObserver(() => this.view && this.rescale()).observe(svg);
  }
}
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
