// Routeplanner voor Snow Space Salzburg. Werkt in de browser én in Node (voor tests).
// Netwerk: zie tools/export_app.py.  Alle tijden in seconden, afstanden in meter.

const SPEED = { p: 4.2, r: 3.5, w: 1.0 };                       // gemiddelde groepssnelheid (8 pers.) incl. wachten op elkaar
const LIFT_SPEED = { chair_lift: 5, gondola: 6, cable_car: 8, mixed_lift: 5, 't-bar': 3, platter: 3,
  drag_lift: 3, j_bar: 3, rope_tow: 2, magic_carpet: 1 };
const LIFT_WAIT = 180;                                           // wachten + instappen per lift (groep van 8)

export class Planner {
  constructor(net, { tempo = 1 } = {}) {
    net = { ...net, segs: fineSegs(net) };   // elk kaartpunt wordt een knoop: hutten/GPS kunnen overal op een piste liggen
    this.net = net;
    this.tempo = tempo;            // 0.8 = rustig, 1 = normaal, 1.25 = sportief
    const n = net.nodes.length;
    this.out = Array.from({ length: n }, () => []);
    this.inn = Array.from({ length: n }, () => []);
    net.segs.forEach((s, i) => {
      const [a, b, , , both] = s;
      this.out[a].push([i, b]); this.inn[b].push([i, a]);
      if (both) { this.out[b].push([i, a]); this.inn[a].push([i, b]); }
    });
    // segmenten per bron-edge, in volgorde (voor het afdalen van een volledige piste)
    this.edgeSegs = net.edges.map(() => []);
    net.segs.forEach((s, i) => this.edgeSegs[s[2]].push(i));
    this.edgeSegs = this.edgeSegs.map(list => orderChain(list, net.segs));
    this.huts = net.huts;
    const PRACTICE = /übung|beginner|kinder|wagraini|zauberteppich|förderband|ül |^ul /i;
    this.blocked = new Set();
    net.edges.forEach((e, i) => {
      if (e.k === 'l' && (PRACTICE.test(e.n) || ['rope_tow', 'magic_carpet'].includes(e.t) || (e.len < 400 && (e.up ?? 0) < 60))) this.blocked.add(i);
      if ((e.k === 'p' || e.k === 'r') && PRACTICE.test(e.n)) this.practice = (this.practice || new Set()).add(i);
    });
    this.practice ||= new Set();
  }

  isPiste(ei) { const k = this.net.edges[ei].k; return k === 'p' || k === 'r'; }

  segTime(si, from) {
    const [a, , ei, len] = this.net.segs[si];
    const e = this.net.edges[ei];
    if (e.k === 'l') {
      const t = len / (LIFT_SPEED[e.t] || 4);
      const first = this.edgeSegs[ei][0] === si && a === from; // instappen aan het begin van de lift
      return t + (first ? LIFT_WAIT : 0) + (e.t === 'rope_tow' || e.t === 'magic_carpet' ? 900 : 0);
    }
    return len / ((SPEED[e.k] || 4) * (e.k === 'w' ? 1 : this.tempo));
  }

  // Dijkstra. penalty(ei) vermenigvuldigt de tijd van een segment (bv. al gedane pistes).
  dijkstra(src, { reverse = false, penalty = null, isNew = null } = {}) {
    const n = this.net.nodes.length;
    const dist = new Float64Array(n).fill(Infinity), km = new Float64Array(n).fill(0), fresh = new Float64Array(n).fill(0);
    const prev = new Int32Array(n).fill(-1), prevSeg = new Int32Array(n).fill(-1);
    dist[src] = 0;
    const heap = new Heap();
    heap.push(0, src);
    const adj = reverse ? this.inn : this.out;
    while (heap.size) {
      const [d, u] = heap.pop();
      if (d > dist[u]) continue;
      for (const [si, v] of adj[u]) {
        const ei = this.net.segs[si][2];
        if (this.blocked.has(ei)) continue;
        let w = this.segTime(si, reverse ? v : u);
        if (penalty) w *= penalty(ei);
        const nd = d + w;
        if (nd < dist[v]) {
          dist[v] = nd; prev[v] = u; prevSeg[v] = si;
          km[v] = km[u] + (this.isPiste(ei) ? this.net.segs[si][3] : 0);
          fresh[v] = fresh[u] + (isNew && this.isPiste(ei) && isNew(ei) ? this.net.segs[si][3] : 0);
          heap.push(nd, v);
        }
      }
    }
    return { dist, prev, prevSeg, km, fresh };
  }

  pathTo(res, target) {          // lijst van [segIndex, vanNode, naarNode]
    const out = [];
    for (let v = target; res.prev[v] !== -1; v = res.prev[v]) out.push([res.prevSeg[v], res.prev[v], v]);
    return out.reverse();
  }
  pathFrom(resRev, src) {        // pad src -> doel uit een omgekeerde Dijkstra
    const out = [];
    for (let v = src; resRev.prev[v] !== -1; v = resRev.prev[v]) out.push([resRev.prevSeg[v], v, resRev.prev[v]]);
    return out;
  }

  nearestNode(lat, lon, { pisteOnly = true } = {}) {
    let best = -1, bd = Infinity;
    const c = Math.cos(lat * Math.PI / 180);
    const ok = pisteOnly ? this._pisteNodes ??= this._calcPisteNodes() : null;
    this.net.nodes.forEach(([la, lo], i) => {
      if (ok && !ok[i]) return;
      const d = (la - lat) ** 2 + ((lo - lon) * c) ** 2;
      if (d < bd) { bd = d; best = i; }
    });
    return { node: best, dist: Math.sqrt(bd) * 111320 };
  }
  _calcPisteNodes() {
    const ok = new Uint8Array(this.net.nodes.length);
    this.net.segs.forEach(s => { const k = this.net.edges[s[2]].k; if (k === 'p' || k === 'r') for (const n of s[5]) ok[n] = 1; });
    this.edgeSegs.forEach((ch, ei) => { if (this.net.edges[ei].k === 'l' && ch.length) { ok[this.net.segs[ch[0]][0]] = 1; ok[this.net.segs[ch[ch.length - 1]][1]] = 1; } });
    return ok;
  }

  /**
   * Plant een (halve) dag.
   * opts: { start, end ('home' | 'hut' | nodeIndex), km, done:Set<edgeIndex>, startTime:'09:00', close:'16:30',
   *         seed, avoid:Set<edgeIndex> }
   */
  planLeg(opts) {
    const net = this.net;
    const done = opts.done || new Set();
    const today = opts.today || new Set();
    const home = opts.end === 'hut' ? null : (opts.end === 'home' || opts.end == null ? net.base.node : opts.end);
    const closeT = toSec(opts.close || net.lifts_close);
    let t = toSec(opts.startTime || net.lifts_open);
    const target = opts.km * 1000;
    const rnd = mulberry(opts.seed ?? 1);
    const pen = ei => (this.isPiste(ei) && (done.has(ei) || today.has(ei))) ? 1.6 : 1;
    const toHome = home != null ? this.dijkstra(home, { reverse: true }) : null;
    let pos = opts.start ?? net.base.node, km = 0, liftKm = 0, walkM = 0;
    const steps = [];
    const add = (si, a, b) => {
      const ei = net.segs[si][2];
      const dt = this.segTime(si, a);
      steps.push({ si, a, b, ei, t0: t, t1: t + dt });
      t += dt;
      if (this.isPiste(ei)) { km += net.segs[si][3]; today.add(ei); }
      else if (net.edges[ei].k === 'l') liftKm += net.segs[si][3];
      else walkM += net.segs[si][3];
    };
    const candidates = net.edges.map((e, ei) => ei).filter(ei => this.isPiste(ei) && net.edges[ei].len >= 200 && !this.practice.has(ei));

    for (let guard = 0; guard < 200; guard++) {
      const D = this.dijkstra(pos, { penalty: pen, isNew: ei => !done.has(ei) && !today.has(ei) });
      let best = null, bestScore = -1;
      for (const ei of candidates) {
        if (done.has(ei) || today.has(ei)) continue;
        const chain = this.edgeSegs[ei];
        if (!chain.length) continue;
        const s0 = net.segs[chain[0]][0], s1 = net.segs[chain[chain.length - 1]][1];
        if (!isFinite(D.dist[s0])) continue;
        const eKm = net.edges[ei].len, eT = eKm / (SPEED.p * this.tempo);
        const homeKm = toHome ? toHome.km[s1] : 0, homeT = toHome ? toHome.dist[s1] : 0;
        if (toHome && !isFinite(homeT)) continue;
        if (km + D.km[s0] + eKm + homeKm > target * 1.12) continue;
        if (t + D.dist[s0] + eT + homeT > closeT - 600) continue;
        // kilometers nieuwe piste per minuut, met wat toeval voor variatie
        const score = (eKm + D.fresh[s0]) / (D.dist[s0] + eT + 60) * (0.85 + 0.3 * rnd());
        if (score > bestScore) { bestScore = score; best = { ei, s0 }; }
      }
      if (!best) break;
      for (const [si, a, b] of this.pathTo(D, best.s0)) add(si, a, b);
      let cur = best.s0;
      for (const si of this.edgeSegs[best.ei]) { const s = net.segs[si]; add(si, cur, s[1]); cur = s[1]; }
      pos = cur;
      const homeKm = toHome ? toHome.km[pos] : 0;
      if (km + homeKm >= target * 0.92) break;
    }
    let endHut = null;
    if (toHome) {
      for (const [si, a, b] of this.pathFrom(toHome, pos)) add(si, a, b);
      pos = home;
    } else {   // dichtstbijzijnde hut op de berg voor de lunch
      const D = this.dijkstra(pos);
      let bt = Infinity;
      for (const h of this.huts) {
        if (!h.off || h.ele < 1150) continue;
        if (D.dist[h.node] < bt) { bt = D.dist[h.node]; endHut = h; }
      }
      if (endHut) { for (const [si, a, b] of this.pathTo(D, endHut.node)) add(si, a, b); pos = endHut.node; }
    }
    return { steps, km: km / 1000, liftKm: liftKm / 1000, walkM: Math.round(walkM), end: pos, endHut, t0: toSec(opts.startTime || net.lifts_open), t1: t, today };
  }

  /** Dagplan: { kmAM, kmPM } of { kmDay }.  Geeft voormiddag, lunchhut en namiddag terug. */
  planDay({ kmAM, kmPM, kmDay, done = new Set(), startTime = '09:00', lunchMin = 75, seed = 1, close } = {}) {
    if (kmDay != null && (kmAM == null || kmPM == null)) { kmAM = kmDay * 0.55; kmPM = kmDay * 0.45; }
    const today = new Set();
    const am = this.planLeg({ km: kmAM, end: 'hut', done, today, startTime, seed, close });
    const pmStart = fromSec(am.t1 + lunchMin * 60);
    const pm = this.planLeg({ km: kmPM, start: am.end, end: 'home', done, today, startTime: pmStart, seed: seed + 7, close });
    return { am, lunch: am.endHut, pm, km: am.km + pm.km, liftKm: am.liftKm + pm.liftKm, walkM: am.walkM + pm.walkM, today };
  }

  /** "Ski naar": snelste route van een positie naar een knoop (vriend, hut, hotel). */
  skiTo(fromNode, toNode, startTime) {
    const D = this.dijkstra(fromNode);
    if (!isFinite(D.dist[toNode])) return null;
    let t = startTime ? toSec(startTime) : 0;
    const steps = this.pathTo(D, toNode).map(([si, a, b]) => {
      const dt = this.segTime(si, a); const s = { si, a, b, ei: this.net.segs[si][2], t0: t, t1: t + dt }; t += dt; return s;
    });
    return { steps, minutes: Math.round(D.dist[toNode] / 60), km: D.km[toNode] / 1000 };
  }

  /** Samenvatting: opeenvolgende stukken van dezelfde lift/piste samengevoegd + hutten onderweg. */
  summarize(steps) {
    const net = this.net, out = [];
    for (const s of steps) {
      const e = net.edges[s.ei];
      if (e.k === 'w' && net.segs[s.si][3] < 25) continue;   // kortere stukjes zijn gewoon doorglijden
      const name = e.n || (e.k === 'l' ? 'lift' : e.k === 'w' ? 'te voet' : 'piste');
      const last = out[out.length - 1];
      if (last && last.k === e.k && last.name === name && (e.k !== 'l' || last.ei === s.ei)) {
        last.len += net.segs[s.si][3]; last.t1 = s.t1; last.nodes.push(s.b); continue;
      }
      out.push({ k: e.k, name, d: e.d, t: e.t, ei: s.ei, len: net.segs[s.si][3], t0: s.t0, t1: s.t1, nodes: [s.a, s.b] });
    }
    // hutten binnen ~120 m van de route
    const visited = new Set();
    for (const s of steps) for (const n of net.segs[s.si][5]) visited.add(n);
    const near = [];
    for (const h of this.huts) {
      const [hla, hlo] = [h.lat, h.lon];
      let ok = visited.has(h.node);
      if (!ok) for (const n of visited) { const [la, lo] = net.nodes[n]; if (Math.abs(la - hla) < 0.0006 && Math.abs(lo - hlo) < 0.0009) { ok = true; break; } }
      if (ok) {
        const st = steps.find(s => net.segs[s.si][5].includes(h.node));
        near.push({ ...h, at: st ? fromSec(st.t0) : null });
      }
    }
    const tot = k => out.filter(l => l.k === k).reduce((a, l) => a + l.len, 0);
    near.sort((a, b) => (a.at || '99') < (b.at || '99') ? -1 : 1);
    out.forEach(l => l.len = Math.round(l.len));
    return { legs: out, huts: near, skiKm: (tot('p') + tot('r')) / 1000, liftKm: tot('l') / 1000, walkM: Math.round(tot('w')),
             walks: out.filter(l => l.k === 'w').map(l => ({ m: l.len, at: fromSec(l.t0) })) };
  }

  geometry(steps) {
    return steps.map(s => ({ ei: s.ei, k: this.net.edges[s.ei].k, d: this.net.edges[s.ei].d,
      pts: this.net.segs[s.si][5].map(n => [this.net.nodes[n][0], this.net.nodes[n][1]]) }));
  }
}

// ---------- hulpjes ----------
function fineSegs(net) {
  if (net._fine) return net._fine;
  const out = [];
  for (const [, , ei, , both, path] of net.segs) {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i], [la1, lo1] = net.nodes[a], [la2, lo2] = net.nodes[b];
      const len = Math.hypot((la2 - la1) * 111320, (lo2 - lo1) * 111320 * Math.cos(la1 * Math.PI / 180));
      out.push([a, b, ei, len, both, [a, b]]);
    }
  }
  return (net._fine = out);
}
function orderChain(list, segs) {
  if (list.length < 2) return list;
  const starts = new Map(list.map(i => [segs[i][0], i]));
  const ends = new Set(list.map(i => segs[i][1]));
  let first = list.find(i => !ends.has(segs[i][0])) ?? list[0];
  const out = [first], used = new Set([first]);
  while (out.length < list.length) {
    const nx = starts.get(segs[out[out.length - 1]][1]);
    if (nx == null || used.has(nx)) break;
    out.push(nx); used.add(nx);
  }
  return out.length === list.length ? out : list;
}
export const toSec = s => { const [h, m] = String(s).split(':').map(Number); return h * 3600 + m * 60; };
export const fromSec = t => { t = Math.round(t / 60); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(k, v) { const K = this.k, V = this.v; let i = K.length; K.push(k); V.push(v);
    while (i > 0) { const p = (i - 1) >> 1; if (K[p] <= k) break; K[i] = K[p]; V[i] = V[p]; i = p; } K[i] = k; V[i] = v; }
  pop() { const K = this.k, V = this.v, rk = K[0], rv = V[0], lk = K.pop(), lv = V.pop();
    if (K.length) { let i = 0; const n = K.length;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && K[c + 1] < K[c]) c++; if (K[c] >= lk) break; K[i] = K[c]; V[i] = V[c]; i = c; }
      K[i] = lk; V[i] = lv; }
    return [rk, rv]; }
}
