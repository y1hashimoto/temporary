/* 簡易 Service Worker: オフラインでも開けるようにファイルをキャッシュ
 * ネットワーク優先 (更新があればすぐ反映)、つながらないときだけキャッシュを使う */
const CACHE = 'cube-guide-v2';
const FILES = ['./', './index.html', './css/style.css', './js/cubemodel.js', './js/render3d.js', './js/camera.js', './js/app.js',
  './js/worker.js', './js/analysis.js', './js/search4.js', './js/data_b2.js', './js/solver2.js', './js/solver4.js',
  './vendor/cubejs/cube.js', './vendor/cubejs/solve.js', './manifest.webmanifest', './icon.svg'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then(res => {
      if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match('./index.html')))
  );
});
