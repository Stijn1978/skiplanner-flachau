// Routeplanner voor Snow Space Salzburg. Werkt in de browser én in Node (voor tests).
// Netwerk: zie tools/export_app.py.  Alle tijden in seconden, afstanden in meter.

const SPEED = { p: 4.2, r: 3.5, w: 1.0 };                       // gemiddelde groepssnelheid (8 pers.) incl. wachten op elkaar
const LIFT_SPEED = { chair_lift: 5, gondola: 6, cable_car: 8, mixed_lift: 5, 't-bar': 3, platter: 3,
  drag_lift: 3, j_bar: 3, rope_tow: 2, magic_carpet: 1 };
const LIFT_WAIT = 180;                                           // wachten + instappen per lift (groep van 8)

export class Planner {
  constructor(net, { tempo = 1 } = {}) {
    this.rawSegs = net.segs;     // originele segmenten (zon/schaduw is per origineel segment berekend)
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
    // hutten voor de lunch (officieel, op de berg) en après-ski's van waaruit je zonder lift naar het hotel/startpunt skiet
    this.lunchHuts = this.huts.filter(h => h.off && h.ele >= 1150);
    if (!this.lunchHuts.length) this.lunchHuts = this.huts.filter(h => h.ele >= 1150);
    const down = this.dijkstra(net.base.node, { reverse: true, noLifts: true });
    this.apresHuts = this.huts.filter(h => h.apres && h.node !== net.base.node && isFinite(down.dist[h.node]));
    this.avoid = new Set();        // hutten met 1–2 sterren: niet meer inplannen
    // slecht weer (harde wind, mist): hoge pistes en liften mijden. Hoogste punt per edge; grens = 55 % tussen dal en top
    this.edgeTop = new Float32Array(net.edges.length);
    for (const s of net.segs) this.edgeTop[s[2]] = Math.max(this.edgeTop[s[2]], net.nodes[s[0]][2] ?? 0, net.nodes[s[1]][2] ?? 0);
    const baseEle = net.nodes[net.base.node][2] ?? 0, maxEle = Math.max(...this.edgeTop);
    this.highEle = Math.round(baseEle + 0.55 * (maxEle - baseEle));
    // deel van elke piste/lift boven die grens (0–1)
    const hiLen = new Float64Array(net.edges.length), len = new Float64Array(net.edges.length);
    for (const s of net.segs) { len[s[2]] += s[3]; if (Math.max(net.nodes[s[0]][2] ?? 0, net.nodes[s[1]][2] ?? 0) > this.highEle) hiLen[s[2]] += s[3]; }
    this.highFrac = Float32Array.from(len, (L, i) => L ? hiLen[i] / L : 0);
    this.lowMode = false;
    this.sun = null;               // zon per edge en tijdslot (zie setSun); sunOn: de planner zoekt de zon op
    this.sunOn = false;
  }
  /** sun = { t0:'08:30', step:30, n:17 }, masks = bitmasker per origineel segment (bit k = zon op t0 + k·step). */
  setSun(sun, masks) {
    if (!sun || !masks || masks.length !== this.rawSegs.length) { this.sun = null; return; }
    const E = this.net.edges.length, n = sun.n, f = new Float32Array(E * n), L = new Float64Array(E);
    this.rawSegs.forEach((s, i) => { const ei = s[2], len = s[3], m = masks[i]; L[ei] += len; for (let k = 0; k < n; k++) if (m & (1 << k)) f[ei * n + k] += len; });
    for (let ei = 0; ei < E; ei++) if (L[ei]) for (let k = 0; k < n; k++) f[ei * n + k] /= L[ei];
    this.sun = { t0: toSec(sun.t0), step: sun.step * 60, n, f };
  }
  // deel van de pistemeters van een route in de zon (bij helder weer), 0–1; null zonder zondata
  sunShare(steps) {
    if (!this.sun) return null;
    let a = 0, b = 0;
    for (const st of steps) { if (!this.isPiste(st.ei)) continue; const L = this.net.segs[st.si][3]; b += L; a += L * this.sunAt(st.ei, (st.t0 + st.t1) / 2); }
    return b ? a / b : null;
  }
  // deel (0–1) van edge ei in de zon om t (seconden sinds middernacht), bij helder weer
  sunAt(ei, t) {
    const S = this.sun; if (!S) return null;
    const k = Math.max(0, Math.min(S.n - 1, Math.round((t - S.t0) / S.step)));
    return S.f[ei * S.n + k];
  }
  isHigh(ei) { return this.lowMode && (this.net.edges[ei].k === 'l' ? this.edgeTop[ei] > this.highEle : this.highFrac[ei] > 0.4); }
  highPen(ei) { return this.lowMode ? (this.net.edges[ei].k === 'l' ? (this.edgeTop[ei] > this.highEle ? 4 : 1) : 1 + 4 * this.highFrac[ei]) : 1; }
  // lijst zonder vermeden hutten (valt terug op de volledige lijst als er niets overblijft)
  pick(list) { const l = list.filter(h => !this.avoid.has(h)); return l.length ? l : list; }
  isBlack(ei) { return this.net.edges[ei].d === 'advanced'; }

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
  dijkstra(src, { reverse = false, penalty = null, isNew = null, noLifts = false } = {}) {
    const n = this.net.nodes.length;
    const dist = new Float64Array(n).fill(Infinity), km = new Float64Array(n).fill(0), fresh = new Float64Array(n).fill(0);
    const tm = new Float64Array(n).fill(0);   // echte tijd (zonder strafpunten), voor de haalbaarheid
    const prev = new Int32Array(n).fill(-1), prevSeg = new Int32Array(n).fill(-1);
    const heap = new Heap();
    for (const s0 of [].concat(src)) { dist[s0] = 0; heap.push(0, s0); }   // één of meerdere startpunten
    const adj = reverse ? this.inn : this.out;
    while (heap.size) {
      const [d, u] = heap.pop();
      if (d > dist[u]) continue;
      for (const [si, v] of adj[u]) {
        const ei = this.net.segs[si][2];
        if (this.blocked.has(ei) || (noLifts && this.net.edges[ei].k === 'l')) continue;
        const raw = this.segTime(si, reverse ? v : u);
        const w = penalty ? raw * penalty(ei) : raw;
        const nd = d + w;
        if (nd < dist[v]) {
          dist[v] = nd; prev[v] = u; prevSeg[v] = si; tm[v] = tm[u] + raw;
          km[v] = km[u] + (this.isPiste(ei) ? this.net.segs[si][3] : 0);
          fresh[v] = fresh[u] + (isNew && this.isPiste(ei) && isNew(ei) ? this.net.segs[si][3] : 0);
          heap.push(nd, v);
        }
      }
    }
    return { dist, prev, prevSeg, km, fresh, tm };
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
   * Plant een halve dag.
   * opts: { start, end: 'home' | nodeIndex | [nodeIndex…] (het dichtstbijzijnde eindpunt wordt gekozen),
   *         km, done:Set<edgeIndex>, today:Set, startTime:'09:00', until:'13:00' (uiterlijk aankomen),
   *         close:'16:30', seed, black:'none'|'some'|'more', pause:{ every, min, last } (seconden) }
   */
  planLeg(opts) {
    const net = this.net;
    const done = opts.done || new Set();
    const today = opts.today || new Set();
    const black = opts.black || 'some';
    const home = opts.end === 'home' || opts.end == null ? net.base.node : opts.end;
    const closeT = toSec(opts.close || net.lifts_close);
    const limit = Math.min(closeT - 600, opts.until ? toSec(opts.until) : Infinity);
    let t = toSec(opts.startTime || net.lifts_open);
    const target = opts.km * 1000;
    const rnd = mulberry(opts.seed ?? 1);
    const blackPen = black === 'none' ? 6 : black === 'some' ? 1.5 : 1;
    const hp = ei => this.highPen(ei);
    // zon opzoeken: pistes in de schaduw (op het huidige uur) tellen zwaarder door, ook als verbinding
    const shade = ei => this.sunOn && this.sun && this.isPiste(ei) ? 1 + 0.8 * (1 - this.sunAt(ei, t)) : 1;
    const pen = ei => (this.isPiste(ei) ? ((done.has(ei) || today.has(ei)) ? 1.6 : 1) * (this.isBlack(ei) ? blackPen : 1) : 1) * hp(ei) * shade(ei);
    const toHome = this.dijkstra(home, { reverse: true, penalty: ei => (this.isPiste(ei) && this.isBlack(ei) ? blackPen : 1) * hp(ei) });
    let pos = opts.start ?? net.base.node, km = 0, liftKm = 0, walkM = 0, blackKm = 0;
    const steps = [], pauses = [];
    const P = opts.pause; let lastBreak = P ? (P.last ?? t) : 0;
    const add = (si, a, b) => {
      const ei = net.segs[si][2];
      const dt = this.segTime(si, a);
      steps.push({ si, a, b, ei, t0: t, t1: t + dt });
      t += dt;
      if (this.isPiste(ei)) { km += net.segs[si][3]; today.add(ei); if (this.isBlack(ei)) blackKm += net.segs[si][3]; }
      else if (net.edges[ei].k === 'l') liftKm += net.segs[si][3];
      else walkM += net.segs[si][3];
    };
    const candidates = net.edges.map((e, ei) => ei).filter(ei => this.isPiste(ei) && net.edges[ei].len >= 200 && !this.practice.has(ei));

    for (let guard = 0; guard < 200; guard++) {
      const D = this.dijkstra(pos, { penalty: pen, isNew: ei => !done.has(ei) && !today.has(ei) });
      let best = null, bestScore = -1;
      // eerst alleen nieuwe pistes; zijn er geen meer die passen, dan ook pistes van vorige dagen (nooit twee keer dezelfde vandaag)
      for (const again of [false, true]) {
       if (best) break;
       for (const ei of candidates) {
        if (today.has(ei) || (!again && (done.has(ei) || this.isHigh(ei)))) continue;
        const isBlack = this.isBlack(ei);
        const blackCap = Math.max(Math.min(target, km + net.edges[ei].len + 5000) * 0.15, 1200);
        if (isBlack && (black === 'none' || (black === 'some' && blackKm + net.edges[ei].len > blackCap))) continue;
        const chain = this.edgeSegs[ei];
        if (!chain.length) continue;
        const s0 = net.segs[chain[0]][0], s1 = net.segs[chain[chain.length - 1]][1];
        if (!isFinite(D.dist[s0])) continue;
        const eKm = net.edges[ei].len, eT = eKm / (SPEED.p * this.tempo);
        if (!isFinite(toHome.dist[s1])) continue;
        const homeKm = toHome.km[s1], homeT = toHome.tm[s1];
        if (km + D.km[s0] + eKm + homeKm > target * 1.12) continue;
        // pauze die nog komt meerekenen in de tijd
        const pauseLeft = P && t + D.tm[s0] + eT - lastBreak > P.every ? P.min : 0;
        if (t + D.tm[s0] + eT + homeT + pauseLeft > limit) continue;
        // kilometers nieuwe piste per minuut, met wat toeval voor variatie; zwart iets minder graag
        const score = (eKm + D.fresh[s0]) / (D.dist[s0] + eT + 60) * (0.85 + 0.3 * rnd()) * (isBlack && black === 'some' ? 0.5 : 1)
          * (this.sunOn && this.sun ? 0.2 + 1.6 * this.sunAt(ei, t + D.tm[s0] + eT / 2) ** 1.5 : 1);   // zon opzoeken: zonnige pistes veel liever dan schaduw
        if (score > bestScore) { bestScore = score; best = { ei, s0 }; }
       }
      }
      if (!best) break;
      for (const [si, a, b] of this.pathTo(D, best.s0)) add(si, a, b);
      let cur = best.s0;
      for (const si of this.edgeSegs[best.ei]) { const s = net.segs[si]; add(si, cur, s[1]); cur = s[1]; }
      pos = cur;
      // pauze: na ±75 min skiën de dichtstbijzijnde hut (max. 12 min omweg), als het nog in de tijd past
      if (P && t - lastBreak >= P.every && limit - t > 60 * 60) {   // geen pauze vlak voor de lunch of het einde
        const H = this.dijkstra(pos);
        let hut = null, bt = 12 * 60;
        for (const h of this.huts) if (h.ele >= 1000 && !this.avoid.has(h) && H.dist[h.node] < bt && isFinite(toHome.dist[h.node])) { bt = H.dist[h.node]; hut = h; }
        if (hut && t + bt + P.min + toHome.tm[hut.node] <= limit) {
          for (const [si, a, b] of this.pathTo(H, hut.node)) add(si, a, b);
          pos = hut.node;
          pauses.push({ hut, t0: t, t1: t + P.min, at: steps.length });
          t += P.min; lastBreak = t;
        }
      }
      if (km + toHome.km[pos] >= target * 0.92) break;
    }
    if (!isFinite(toHome.dist[pos])) pos = pos;   // (komt niet voor: kandidaten zijn altijd terug bereikbaar)
    for (const [si, a, b] of this.pathFrom(toHome, pos)) add(si, a, b);
    if (isFinite(toHome.dist[pos])) pos = steps.length ? steps[steps.length - 1].b : pos;
    const endHut = this.huts.find(h => h.node === pos) || null;
    return { steps, pauses, km: km / 1000, liftKm: liftKm / 1000, blackKm: blackKm / 1000, walkM: Math.round(walkM), end: pos, endHut,
             t0: toSec(opts.startTime || net.lifts_open), t1: t, today, lastBreak };
  }

  /**
   * Dagplan: { kmAM, kmPM } of { kmDay }.  Voormiddag tot de lunchhut (uiterlijk lunchAt), lunch,
   * namiddag tot endAt in een après-ski (end:'apres', met afdaling zonder lift naar het hotel) of aan het hotel.
   * Elke ±75 min een korte pauze in een hut.
   */
  planDay({ kmAM, kmPM, kmDay, done = new Set(), startTime = '09:00', lunchAt = '13:00', lunchMin = 60, endAt = '16:00',
            end = 'apres', black = 'some', pauseMin = 20, pauseEvery = 75, seed = 1, close,
            phase = 'am', startNode, today: today0, lastBreak, goal } = {}) {
    // goal: lijst hutten waar de lunch moet vallen (doel van de dag: een bepaalde hut of een deel van het gebied)
    // phase 'am': vanaf startNode/startTime tot de lunch en dan de namiddag; 'pm': alleen de rest van de namiddag (bijsturen onderweg)
    if (kmDay != null && (kmAM == null || kmPM == null)) { kmAM = kmDay * 0.55; kmPM = kmDay * 0.45; }
    if (kmAM == null) kmAM = 999;     // modus "dagritme": de tijd vullen tot de lunch en tot endAt
    if (kmPM == null) kmPM = 999;
    const today = today0 || new Set(), every = pauseEvery * 60, min = pauseMin * 60;
    const t00 = toSec(startTime);
    const am = phase === 'am'
      ? this.planLeg({ km: kmAM, start: startNode, end: (goal?.length ? goal : this.pick(this.lunchHuts)).map(h => h.node), until: lunchAt, done, today, startTime, seed, close, black,
                       pause: { every, min, last: lastBreak } })
      : { steps: [], pauses: [], km: 0, liftKm: 0, blackKm: 0, walkM: 0, end: startNode, endHut: null, t0: t00, t1: t00, today };
    const pmT0 = phase === 'am' ? am.t1 + lunchMin * 60 : t00;
    const apres = end === 'apres' && this.apresHuts.length ? this.pick(this.apresHuts) : null;
    const pm = this.planLeg({ km: kmPM, start: am.end, end: apres ? apres.map(h => h.node) : 'home', until: endAt, done, today,
                              startTime: fromSec(pmT0), seed: seed + 7, close, black, pause: { every, min, last: phase === 'am' ? pmT0 : (lastBreak ?? pmT0) } });
    const descent = apres ? this.descent(pm.end) : null;   // na de après-ski: afdaling naar het hotel, zonder lift
    return { am, lunch: phase === 'am' ? am.endHut : null, lunchMin, pm, apres: apres ? pm.endHut : null, descent,
             km: am.km + pm.km, liftKm: am.liftKm + pm.liftKm, blackKm: am.blackKm + pm.blackKm, walkM: am.walkM + pm.walkM, today };
  }

  // lunchhutten in een deel van het gebied (sector); terugval: elke hut in die sector
  sectorHuts(s) { const l = this.lunchHuts.filter(h => h.s === s); return l.length ? this.pick(l) : this.huts.filter(h => h.s === s); }

  descent(from) {
    const D = this.dijkstra(from, { noLifts: true }), b = this.net.base.node;
    if (!isFinite(D.dist[b])) return null;
    let tt = 0;
    const steps = this.pathTo(D, b).map(([si, a, c]) => { const dt = this.segTime(si, a); const st = { si, a, b: c, ei: this.net.segs[si][2], t0: tt, t1: tt + dt }; tt += dt; return st; });
    return { steps, minutes: Math.round(D.dist[b] / 60), km: D.km[b] / 1000 };
  }

  /**
   * Huttentocht: zoveel mogelijk hutten en bars op één dag binnen `km` km afdaling.
   * Gulzig met toeval, meerdere pogingen; de beste (meeste stops) wint. Liften tellen niet mee in de km.
   * Elke stop duurt stopMin; de eerste restaurantstop rond lunchAt wordt de lunch (lunchMin).
   */
  planCrawl({ km: K = 20, done = new Set(), startTime = '09:00', lunchAt = '13:00', lunchMin = 60, endAt = '16:00',
              end = 'apres', black = 'some', stopMin = 20, close, tries = 8, seed = 1, like = null } = {}) {
    let best = null;
    for (let i = 0; i < tries; i++) {
      const r = this._crawl({ K: K * 1000, done, startTime, lunchAt, lunchMin, endAt, end, black, stopMin, close, seed: seed * 101 + i, like });
      // eerst: ongeveer de gevraagde km skiën; daarbinnen de meeste stops
      const val = x => x.stops.length - Math.max(0, 0.85 * K - x.km) / Math.max(K, 1) * 20;
      if (!best || val(r) > val(best)) best = r;
    }
    return best;
  }
  _crawl({ K, done, startTime, lunchAt, lunchMin, endAt, end, black, stopMin, close, seed, like }) {
    const net = this.net, rnd = mulberry(seed);
    const limit = Math.min(toSec(close || net.lifts_close) - 600, toSec(endAt));
    const blackPen = black === 'none' ? 6 : black === 'some' ? 1.5 : 1;
    const pen = ei => (this.isPiste(ei) ? (this.isBlack(ei) ? blackPen : 1) * (done.has(ei) ? 1.15 : 1) : 1) * this.highPen(ei);
    const apresList = end === 'apres' && this.apresHuts.length ? this.pick(this.apresHuts) : null;
    const ends = apresList ? apresList.map(h => h.node) : [net.base.node];
    const toEnd = this.dijkstra(ends, { reverse: true, penalty: pen });
    const huts = this.huts.filter(h => !this.avoid.has(h) && isFinite(toEnd.dist[h.node]));
    const lunchT = toSec(lunchAt), stay = stopMin * 60;
    let t = toSec(startTime), pos = net.base.node, km = 0, liftKm = 0, walkM = 0, blackKm = 0, hadLunch = false;
    const steps = [], stops = [], today = new Set(), seen = new Set();
    const add = (si, a, b) => {
      const ei = net.segs[si][2], dt = this.segTime(si, a), L = net.segs[si][3];
      steps.push({ si, a, b, ei, t0: t, t1: t + dt }); t += dt;
      if (this.isPiste(ei)) { km += L; today.add(ei); if (this.isBlack(ei)) blackKm += L; }
      else if (net.edges[ei].k === 'l') liftKm += L; else walkM += L;
    };
    const isRest = h => (h.c || 'restaurant') === 'restaurant' && !h.apres;
    for (let guard = 0; guard < 60; guard++) {
      const D = this.dijkstra(pos, { penalty: pen });
      let pick = null, ps = -1;
      // km-tempo: de resterende km verdelen over de stops die nog in de tijd passen
      const nLeft = Math.max(1, (limit - t) / (stay + 10 * 60));
      const want = Math.max(0, K - km - toEnd.km[pos]) / nLeft;
      for (const h of huts) {
        if (seen.has(h)) continue;
        const n = h.node; if (!isFinite(D.dist[n])) continue;
        const lunchHere = !hadLunch && isRest(h) && t + D.tm[n] >= lunchT - 30 * 60;
        const st = lunchHere ? Math.max(stay, lunchMin * 60) : stay;
        if (km + D.km[n] + toEnd.km[n] > K * 1.08) continue;
        if (t + D.tm[n] + st + toEnd.tm[n] > limit) continue;
        // rond lunchtijd liefst een restaurant; bars en après-ski's tellen iets zwaarder; hoge score van de groep = bonus
        let w = h.apres || h.c === 'bar' || h.c === 'club' ? 1.3 : 1;
        if (!hadLunch && t + D.tm[n] > lunchT + 20 * 60) w *= isRest(h) ? 3 : 0.4;
        if (like) w *= like(h);
        const sc = w / (Math.abs(D.km[n] - want) / 1000 * 0.8 + D.tm[n] / 900 + 0.25) * (0.75 + 0.5 * rnd());
        if (sc > ps) { ps = sc; pick = { h, st, lunchHere }; }
      }
      if (!pick) break;
      for (const [si, a, b] of this.pathTo(D, pick.h.node)) add(si, a, b);
      pos = pick.h.node;
      // andere hutten op hetzelfde punt tellen niet dubbel als aparte tocht, maar wel als stop
      seen.add(pick.h);
      stops.push({ hut: pick.h, t0: t, t1: t + pick.st, at: steps.length, lunch: pick.lunchHere });
      if (pick.lunchHere) hadLunch = true;
      t += pick.st;
    }
    // naar het einde: een après-ski waar we nog niet waren (anders gewoon de dichtstbijzijnde), of het hotel
    let fin = toEnd;
    if (apresList) {
      const fresh = apresList.filter(h => !seen.has(h)).map(h => h.node);
      if (fresh.length) { const F = this.dijkstra(fresh, { reverse: true, penalty: pen }); if (t + F.tm[pos] <= Math.min(limit + 10 * 60, toSec(close || net.lifts_close) - 300) && isFinite(F.dist[pos])) fin = F; }
    }
    for (const [si, a, b] of this.pathFrom(fin, pos)) add(si, a, b);
    if (steps.length) pos = steps[steps.length - 1].b;
    const endHut = apresList ? (this.huts.find(h => h.node === pos && h.apres) || this.huts.find(h => h.node === pos) || null) : null;
    if (endHut && stops.length && stops[stops.length - 1].hut === endHut) stops.pop();   // de laatste stop ís de après-ski
    const t0 = toSec(startTime);
    const am = { steps, pauses: stops, km: km / 1000, liftKm: liftKm / 1000, blackKm: blackKm / 1000, walkM: Math.round(walkM), end: pos, endHut, t0, t1: t, today };
    const pm = { steps: [], pauses: [], km: 0, liftKm: 0, blackKm: 0, walkM: 0, end: pos, endHut, t0: t, t1: t, today };
    return { crawl: true, am, pm, lunch: null, lunchMin, apres: endHut, descent: endHut ? this.descent(pos) : null,
             stops, km: am.km, liftKm: am.liftKm, blackKm: am.blackKm, walkM: am.walkM, today };
  }

  /** "Ski naar": snelste route van een positie naar een knoop (vriend, hut, hotel). */
  skiTo(fromNode, toNode, startTime, { noLifts = false } = {}) {
    const D = this.dijkstra(fromNode, { noLifts });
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
