'use strict';
/* Keeps a copy of the app's own files, so IBA opens without a connection. Business data is never cached here: /api answers
 * always come from the server, and the copy for offline use lives in IndexedDB, per business (store.js).
 * The server fills in VERSION from the contents of the files, so every new version gets a fresh cache. */
const VERSION = '__VERSION__';
const CACHE = 'iba-' + VERSION;
const FILES = ['/', '/style.css', '/core.js', '/store.js', '/voice.js', '/stock.js', '/pdf.js', '/pages.js', '/app.js', '/manifest.webmanifest',
  '/shared/domain.js', '/shared/forecast.js', '/shared/analysis.js', '/shared/nlu.js', '/shared/sesotho.js', '/shared/i18n.js', '/shared/advisor.js', '/shared/recipes.js', '/shared/assistant.js',
  '/fonts/dm-sans.woff2', '/fonts/patrick-hand.woff2', '/icons/icon.svg', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-512.png'];
const SLOW = 4000;

self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('iba-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname === '/sw.js') return;
  const key = e.request.mode === 'navigate' ? '/' : url.pathname;
  e.respondWith((async () => {
    const saved = await (await caches.open(CACHE)).match(key);
    if (!saved) return fetch(e.request);
    // The newest file when the connection is good, the saved one when it is slow or gone.
    try {
      const fresh = await Promise.race([fetch(e.request), new Promise((ok, no) => setTimeout(() => no(new Error('slow')), SLOW))]);
      return fresh.ok || fresh.status === 304 ? fresh : saved;
    } catch { return saved; }
  })());
});
