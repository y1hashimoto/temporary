/* 簡易 Service Worker: オフラインでも開けるようにファイルをキャッシュ */
const CACHE = 'cube-guide-v1';
const FILES = ['./', './index.html', './css/style.css', './js/cubemodel.js', './js/render3d.js', './js/camera.js', './js/app.js',
  './js/worker.js', './js/analysis.js', './js/search4.js', './js/data_b2.js', './js/solver2.js', './js/solver4.js',
  './vendor/cubejs/cube.js', './vendor/cubejs/solve.js', './manifest.webmanifest', './icon.svg'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
});
