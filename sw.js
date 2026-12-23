// 파일을 고쳐 배포할 때마다 VERSION 을 올려야 설치된 기기에 업데이트가 전달된다.
const VERSION = 'monun-6';
const FILES = ['./', 'index.html', 'style.css', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'vendor/mathjax-tex-svg.js', 'vendor/pdf.min.js', 'vendor/pdf.worker.min.js',
  ...['app', 'editor', 'input', 'radial', 'render', 'geom', 'expr', 'store', 'dialogs', 'export', 'pdf'].map(f => `js/${f}.js`)];

self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('monun-') && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('message', e => { if (e.data === 'skip') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
