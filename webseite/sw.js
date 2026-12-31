// Merkt sich die Seite, damit sie auch ohne Internet startet. Pfade sind relativ,
// dadurch funktioniert sie auch in einem Unterordner.
const LAGER = 'langzeitfoto-7';
const DATEIEN = ['./', 'langzeit.js', 'manifest.webmanifest', 'bilder/mond_einzelbild.webp', 'bilder/mond_langzeit.webp', 'bilder/icon_192.png',
  'bilder/art_foto.webp', 'bilder/art_zeit.webp', 'bilder/sensor_mit.webp', 'bilder/sensor_ohne.webp',
  ...Array.from({ length: 25 }, (_, i) => `bilder/spur_${String(i).padStart(2, '0')}.webp`),
  ...Array.from({ length: 12 }, (_, i) => `bilder/einzel_${String(i).padStart(2, '0')}.webp`)];
self.addEventListener('install', e => e.waitUntil(caches.open(LAGER).then(c => c.addAll(DATEIEN)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(n => Promise.all(n.filter(k => k.startsWith('langzeitfoto-') && k !== LAGER).map(k => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // Zuerst die aktuelle Fassung aus dem Netz, sonst die gemerkte.
  e.respondWith(fetch(e.request).then(a => {
    if (a.ok) { const k = a.clone(); e.waitUntil(caches.open(LAGER).then(c => c.put(e.request, k))); }
    return a;
  }).catch(async () => await caches.match(e.request, { ignoreSearch: true }) ?? Response.error()));
});
