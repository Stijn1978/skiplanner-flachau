// Groepsposities. Eigen positie via de gps van de telefoon; delen met de groep via Firebase (sync.js).
// Iedereen zet zelf aan of uit of hij zijn positie deelt. Volgen van de route kan ook zonder te delen.
export const COLORS = ['#d4231b', '#1f66d1', '#0e9f6e', '#f59e0b', '#8b5cf6', '#db2777', '#0891b2', '#65a30d'];
export const INTERVAL = 60_000;          // positie naar de groep: elke 60 seconden

export class Group {
  constructor({ me, sync, onChange, onFix }) {
    this.me = me; this.sync = sync; this.onChange = onChange; this.onFix = onFix;
    this.people = new Map();       // id -> {id,name,color,lat,lon,acc,ts,me}
    this.watch = null; this.lastSent = 0;
    this.sharing = false;          // positie delen met de groep
    this.users = new Set();        // wie heeft de gps nodig: 'share' en/of 'follow'
    sync?.onPeople(all => {
      for (const id of [...this.people.keys()]) if (id !== me.id) this.people.delete(id);
      for (const [id, p] of Object.entries(all)) if (id !== me.id) this.people.set(id, { id, ...p, me: false });
      this.onChange?.();
    });
  }
  get available() { return 'geolocation' in navigator; }
  // gps aan voor een bepaalde reden ('share' of 'follow'); uit als niemand hem nog nodig heeft
  need(why, on) {
    if (on) this.users.add(why); else this.users.delete(why);
    if (this.users.size && this.watch == null) return this.startWatch();
    if (!this.users.size && this.watch != null) { navigator.geolocation.clearWatch(this.watch); this.watch = null; }
    return true;
  }
  startWatch() {
    if (!this.available) return false;
    try {
      this.watch = navigator.geolocation.watchPosition(p => this.onPos(p), e => this.onErr(e),
        { enableHighAccuracy: true, maximumAge: 3_000, timeout: 30_000 });
      return true;
    } catch (e) { this.onErr(e); return false; }
  }
  setSharing(on) {
    this.sharing = on;
    this.need('share', on);
    if (on) { this.lastSent = 0; const p = this.myPos(); if (p) this.send(p); }
    else this.sync?.clearPos(this.me.id).catch(() => {});
    this.onChange?.();
  }
  send(rec) { this.lastSent = Date.now(); this.sync?.sendPos(rec).catch(() => {}); }
  onPos(p) {
    this.error = null;
    const prev = this.people.get(this.me.id);
    const rec = { id: this.me.id, name: this.me.name, color: this.me.color, lat: p.coords.latitude, lon: p.coords.longitude,
      acc: Math.round(p.coords.accuracy), ts: Date.now(), me: true, heading: prev?.heading ?? null,
      t: p.timestamp || Date.now(), speed: p.coords.speed ?? null, alt: p.coords.altitude ?? null };   // voor de statistieken
    // richting: van de gps als die ze geeft, anders uit de vorige positie (als je minstens 8 m bewoog)
    if (p.coords.heading != null && !isNaN(p.coords.heading) && (p.coords.speed ?? 1) > 0.5) rec.heading = p.coords.heading;
    else if (prev) {
      const dy = (rec.lat - prev.lat) * 111320, dx = (rec.lon - prev.lon) * 111320 * Math.cos(rec.lat * Math.PI / 180);
      if (Math.hypot(dx, dy) > 8) rec.heading = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
    }
    this.people.set(rec.id, rec);
    const { t, speed, alt, ...pub } = rec; void t; void speed; void alt;
    if (this.sharing && Date.now() - this.lastSent > INTERVAL - 2000) this.send(pub);
    this.onFix?.(rec);
    this.onChange?.();
  }
  onErr(e) { this.error = e.message || String(e); this.onChange?.(); }
  list() {
    const now = Date.now();
    return [...this.people.values()].map(p => ({ ...p, ...(p.me ? { name: this.me.name, color: this.me.color } : {}), stale: now - p.ts > 5 * 60_000, ago: Math.round((now - p.ts) / 60_000) }));
  }
  myPos() { return this.people.get(this.me.id) || null; }
}
