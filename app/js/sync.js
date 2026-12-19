// Delen via Firebase Realtime Database: posities en gedane pistes van de groep.
// Laadt de Firebase-bibliotheek pas als er een configuratie is (zie firebase-config.js).
import { firebaseConfig, GROUP_CODE } from './firebase-config.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';

export class Sync {
  constructor() { this.ready = null; this.ok = false; this.error = null; }
  get configured() { return !!firebaseConfig; }

  connect() {
    if (!firebaseConfig) return Promise.resolve(false);
    this.ready ??= (async () => {
      try {
        const [{ initializeApp }, auth, db] = await Promise.all([
          import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-database.js')]);
        const app = initializeApp(firebaseConfig);
        await auth.signInAnonymously(auth.getAuth(app));          // anoniem: niemand hoeft een account te maken
        this.db = db; this.root = db.ref(db.getDatabase(app), 'groups/' + GROUP_CODE);
        db.onValue(db.ref(db.getDatabase(app), '.info/connected'), s => { this.online = !!s.val(); this.onStatus?.(); });
        this.ok = true;
        return true;
      } catch (e) {
        this.error = e.code || e.message || String(e); this.onStatus?.();
        return false;
      }
    })();
    return this.ready;
  }
  child(path) { return this.db.child(this.root, path); }

  // ----- posities -----
  async sendPos(rec) {
    if (!await this.connect()) return;
    const { id, name, color, lat, lon, acc, ts, heading } = rec;
    await this.db.set(this.child('pos/' + id), { name, color, lat, lon, acc, ts, heading: heading ?? null });
  }
  async clearPos(id) { if (await this.connect()) await this.db.remove(this.child('pos/' + id)); }
  async onPeople(cb) {
    if (!await this.connect()) return;
    this.db.onValue(this.child('pos'), s => cb(s.val() || {}));
  }

  // ----- hutten: bezocht + sterren, per persoon (huts/{hut}/{persoon} = { v, r, n }) -----
  async setHut(key, who, rec) {
    if (!await this.connect()) return;
    const ref = this.child(`huts/${key}/${who}`);
    await (rec ? this.db.set(ref, rec) : this.db.remove(ref));
  }
  async onHuts(cb) {
    if (!await this.connect()) return;
    this.db.onValue(this.child('huts'), s => cb(s.val() || {}));
  }

  // ----- Dorst!: drankbestelling per persoon (order/{persoon} = { n, c, items: { drank: aantal }, ts }) -----
  async setOrder(who, rec) {
    if (!await this.connect()) return;
    const ref = this.child('order/' + who);
    await (rec ? this.db.set(ref, rec) : this.db.remove(ref));
  }
  async clearOrders() { if (await this.connect()) await this.db.remove(this.child('order')); }
  async onOrders(cb) {
    if (!await this.connect()) return;
    this.db.onValue(this.child('order'), s => cb(s.val() || {}));
  }

  // ----- kamernummers in het hotel (rooms/{persoon} = '214') -----
  async setRoom(who, v) { if (!await this.connect()) return; const ref = this.child('rooms/' + who); await (v ? this.db.set(ref, v) : this.db.remove(ref)); }
  async onRooms(cb) { if (!await this.connect()) return; this.db.onValue(this.child('rooms'), s => cb(s.val() || {})); }

  // ----- gedane pistes (per gebied, sleutel = OSM-id van de piste) -----
  async markDone(area, keys, by) {
    if (!keys.length || !await this.connect()) return;
    const upd = {}, ts = Date.now();
    for (const k of keys) upd[`done/${area}/${k}`] = { by: by || '', ts };
    await this.db.update(this.root, upd);
  }
  async clearDone(area) { if (await this.connect()) await this.db.remove(this.child('done/' + area)); }
  async onDone(area, cb) {
    if (!await this.connect()) return;
    this.offDone?.();
    this.offDone = this.db.onValue(this.child('done/' + area), s => cb(Object.keys(s.val() || {})));
  }
}
