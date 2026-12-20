// Offline-cache: app en pistenetwerk werken zonder bereik op de berg.
const V = 'ski-v19';
const FILES = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/planner.js', 'js/map.js', 'js/group.js', 'js/sync.js', 'js/stats.js', 'js/weather.js', 'js/skipass.js', 'js/firebase-config.js', 'data/net.json', 'data/zauchensee.json', 'data/obertauern.json', 'data/team.enc', 'data/sun.json', 'data/net-relief.jpg', 'data/zauchensee-relief.jpg', 'data/obertauern-relief.jpg', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon.svg', 'icons/apple-touch-icon.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;   // weer/Firebase: rechtstreeks
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
