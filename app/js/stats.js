// Skidag-statistieken uit het gps-spoor van de telefoon (werkt alleen zolang de app open is).
// Elke ±15 s wordt een stukje spoor ingedeeld als skiën, lift of pauze. De hoogte komt van de kaart
// (dichtstbijzijnde punt op een piste of lift), want de gps-hoogte van een telefoon is te onnauwkeurig.

const RAD = Math.PI / 180;
const dist = (la1, lo1, la2, lo2) => Math.hypot((la2 - la1) * 111320, (lo2 - lo1) * 111320 * Math.cos(la1 * RAD));
const MAX_KMH = 130;              // alles daarboven is een gps-fout

export const emptyDay = () => ({ skiM: 0, liftM: 0, downM: 0, upM: 0, runs: 0, maxKmh: 0, skiS: 0, liftS: 0, pauseS: 0,
  firstLift: null, best: null, t0: null, t1: null });

export class Tracker {
  constructor(net) {
    this.net = net;
    this.G = 0.002;                                  // raster (±150–220 m) om snel het dichtste kaartpunt te vinden
    this.grid = new Map();
    net.nodes.forEach(([la, lo], i) => { const k = this.key(la, lo); if (!this.grid.has(k)) this.grid.set(k, []); this.grid.get(k).push(i); });
    this.nodeEdge = new Int32Array(net.nodes.length).fill(-1);   // per kaartpunt: de piste (of lift) waar het bij hoort
    for (const [, , ei, , , path] of net.segs) for (const n of path || []) {
      const cur = this.nodeEdge[n];
      if (cur < 0 || (net.edges[cur].k === 'l' && net.edges[ei].k !== 'l')) this.nodeEdge[n] = ei;
    }
    this.buf = []; this.run = null;
  }
  key(la, lo) { return Math.floor(la / this.G) * 100000 + Math.floor(lo / this.G); }
  nearest(la, lo) {
    let best = -1, bd = 80;
    const i0 = Math.floor(la / this.G), j0 = Math.floor(lo / this.G);
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      for (const n of this.grid.get((i0 + di) * 100000 + j0 + dj) || []) {
        const [a, b] = this.net.nodes[n], d = dist(la, lo, a, b);
        if (d < bd) { bd = d; best = n; }
      }
    }
    return best;
  }

  /** fix: { lat, lon, acc, t (ms), speed (m/s of null), alt }. day: object van emptyDay(), wordt aangepast. */
  add(f, day) {
    if (!(f.acc <= 35)) return false;
    const n = this.nearest(f.lat, f.lon);
    const ele = n >= 0 ? this.net.nodes[n][2] : f.alt;
    if (ele == null) return false;
    const p = { t: f.t / 1000, lat: f.lat, lon: f.lon, ele, n, v: f.speed != null && f.speed >= 0 && f.acc <= 20 ? f.speed : null };
    const prev = this.buf[this.buf.length - 1];
    if (prev && p.t <= prev.t) return false;
    if (prev && p.t - prev.t > 180) { this.flush(day); this.endRun(day); this.buf = []; }   // gat (app was dicht): niet meetellen
    this.buf.push(p);
    day.t0 ??= p.t; day.t1 = p.t;
    if (p.t - this.buf[0].t >= 15) { this.flush(day); return true; }
    return false;
  }
  flush(day) {
    const b = this.buf;
    if (b.length < 2) return;
    // afstand over punten die ≥5 s uit elkaar liggen: anders telt het gps-gewiebel (enkele m per fix) mee
    let d = 0, vmax = 0, k = b[0], onLift = 0;
    for (let i = 1; i < b.length; i++) {
      if (b[i].v != null) vmax = Math.max(vmax, b[i].v);
      if (b[i].t - k.t >= 5 || i === b.length - 1) { d += dist(k.lat, k.lon, b[i].lat, b[i].lon); k = b[i]; }
    }
    for (const q of b) if (q.n >= 0 && this.net.edges[this.nodeEdge[q.n]]?.k === 'l') onLift++;
    const dt = b[b.length - 1].t - b[0].t, dz = b[b.length - 1].ele - b[0].ele, vh = d / dt, vz = dz / dt;
    if (!vmax || vmax > MAX_KMH / 3.6) vmax = Math.min(vh, MAX_KMH / 3.6);   // geen (goede) gps-snelheid: gemiddelde van dit stukje
    let st;
    const lifty = onLift >= b.length * 0.8;    // bijna alle punten op een liftlijn (bv. G-Link: vlakke verbindingsgondel)
    if (vz > 0.4 || (vz > 0.12 && onLift > b.length / 2) || (lifty && vh > 1.5 && vh < 11 && vz > -0.6)) st = 'lift';
    else if (vz < -0.25 || vh > 4) st = 'ski';
    else if (vh < 0.8) st = 'pause';
    else st = vh > 2 ? 'ski' : 'pause';          // vlak stuk: schuiven of aanschuiven
    if (st === 'ski') {
      day.skiM += d; day.skiS += dt; day.downM += Math.max(0, -dz);
      day.maxKmh = Math.max(day.maxKmh, Math.round(vmax * 36) / 10);
      const r = this.run ??= { d: 0, down: 0, dt: 0, names: {} };
      r.d += d; r.down += Math.max(0, -dz); r.dt += dt;
      for (const q of b) { const ei = q.n >= 0 ? this.nodeEdge[q.n] : -1, e = ei >= 0 ? this.net.edges[ei] : null;
        if (e && e.k !== 'l' && e.n) { const nm = (e.r ? e.r + ' ' : '') + e.n; r.names[nm] = (r.names[nm] || 0) + 1; } }
    } else if (st === 'lift') {
      day.liftM += d; day.liftS += dt; day.upM += Math.max(0, dz);
      if (day.firstLift == null) { const dd = new Date(b[0].t * 1000); day.firstLift = dd.getHours() * 60 + dd.getMinutes(); }
      this.endRun(day);
    } else {
      day.pauseS += dt;
      if (this.run && dt > 0) this.run.idle = (this.run.idle || 0) + dt;
      if (this.run?.idle > 180) this.endRun(day);   // lange stop op de piste: afdaling afgesloten
    }
    this.buf = [b[b.length - 1]];
  }
  // een afdaling telt als ze minstens 60 hoogtemeters en 300 m lang is
  endRun(day) {
    const r = this.run; this.run = null;
    if (!r || r.down < 60 || r.d < 300) return;
    day.runs++;
    const kmh = r.d / r.dt * 3.6;
    const name = Object.entries(r.names).sort((a, b) => b[1] - a[1])[0]?.[0] || 'afdaling';
    if (!day.best || kmh > day.best.kmh) day.best = { name, kmh: Math.round(kmh * 10) / 10, km: Math.round(r.d / 100) / 10, down: Math.round(r.down) };
  }
}

/** Samenvatting van een dag; manuele waarden van het horloge (watch) gaan voor. */
export function summary(day, watch = {}) {
  const w = watch || {};
  return {
    skiKm: w.skiKm ?? Math.round(day.skiM / 100) / 10,
    liftKm: Math.round(day.liftM / 100) / 10,
    downM: w.downM ?? Math.round(day.downM),
    maxKmh: w.maxKmh ?? day.maxKmh,
    runs: w.runs ?? day.runs,
    avgKmh: day.skiS > 60 ? Math.round(day.skiM / day.skiS * 36) / 10 : 0,
    skiMin: Math.round(day.skiS / 60), liftMin: Math.round(day.liftS / 60), pauseMin: Math.round(day.pauseS / 60),
    firstLift: day.firstLift, best: day.best, watch: Object.keys(w).length > 0,
  };
}
