/* PDF Master Pro — offline shell */
const VERSION = 'pmp-v3';
const ASSETS = [
  './',
  './index.html',
  './css/app.css',
  './css/fonts.css',
  './fonts/cairo-arabic-400.woff2', './fonts/cairo-arabic-700.woff2',
  './fonts/cairo-latin-400.woff2', './fonts/cairo-latin-700.woff2',
  './js/core.js', './js/viewer.js', './js/annotate.js', './js/export.js', './js/textpaint.js',
  './js/tools.js', './js/color.js', './js/menu.js', './js/app.js', './js/diag.js',
  './vendor/pdf.min.mjs', './vendor/pdf.worker.min.mjs',
  './vendor/pdf-lib.min.js', './vendor/jszip.min.js'
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()).catch(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(r => { const cp = r.clone(); caches.open(VERSION).then(c => c.put(req, cp)); return r; })
      .catch(() => caches.match('./index.html').then(r => r || caches.match('./'))));
    return;
  }
  e.respondWith(caches.match(req).then(hit => {
    const net = fetch(req).then(r => { if (r && r.ok) { const cp = r.clone(); caches.open(VERSION).then(c => c.put(req, cp)); } return r; }).catch(() => hit);
    return hit || net;
  }));
});
