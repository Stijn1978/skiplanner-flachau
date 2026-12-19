// Groepsposities. Nu: alleen lokaal (eigen positie). Later: Supabase Realtime (zie README).
// Interface blijft gelijk, zodat de app niet verandert als de backend gekoppeld wordt.
export const COLORS = ['#d4231b', '#1f66d1', '#0e9f6e', '#f59e0b', '#8b5cf6', '#db2777', '#0891b2', '#65a30d'];
const INTERVAL = 30_000;

export class Group {
  constructor({ me, onChange }) {
    this.me = me; this.onChange = onChange;
    this.people = new Map();       // id -> {id,name,color,lat,lon,acc,ts}
    this.watch = null; this.lastSent = 0;
    this.backend = null;           // wordt later: new SupabaseBackend(...)
  }
  get available() { return 'geolocation' in navigator; }
  start() {
    if (!this.available || this.watch != null) return false;
    try {
      this.watch = navigator.geolocation.watchPosition(p => this.onPos(p), e => this.onErr(e),
        { enableHighAccuracy: true, maximumAge: 15_000, timeout: 30_000 });
      return true;
    } catch (e) { this.onErr(e); return false; }
  }
  stop() { if (this.watch != null) navigator.geolocation.clearWatch(this.watch); this.watch = null; }
  onPos(p) {
    const rec = { id: this.me.id, name: this.me.name, color: this.me.color, lat: p.coords.latitude, lon: p.coords.longitude,
      acc: Math.round(p.coords.accuracy), ts: Date.now(), me: true };
    this.people.set(rec.id, rec);
    if (this.backend && Date.now() - this.lastSent > INTERVAL - 2000) { this.lastSent = Date.now(); this.backend.send(rec).catch(() => {}); }
    this.onChange?.();
  }
  onErr(e) { this.error = e.message || String(e); this.onChange?.(); }
  list() {
    const now = Date.now();
    return [...this.people.values()].map(p => ({ ...p, stale: now - p.ts > 5 * 60_000, ago: Math.round((now - p.ts) / 60_000) }));
  }
  myPos() { return this.people.get(this.me.id) || null; }
}
