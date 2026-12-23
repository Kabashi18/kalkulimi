// Service Worker i Kalkulimit: hap aplikacionin pa internet, shfaq njoftimet push dhe zgjon sinkronizimin.
// VERSION dhe ASSETS plotësohen gjatë build-it (vite.config.js). Të dhënat e Supabase NUK ruhen këtu:
// ato mbahen të enkriptuara nga lib/userStore.js.
const VERSION = '__VERSION__';
const ASSETS = __ASSETS__;
const PREFIX = 'kalkulimi-shell-';
const CACHE = PREFIX + VERSION;
const SHELL = '/index.html';
const HTML_TIMEOUT_MS = 3000;

self.addEventListener('install', (event) => {
  if (ASSETS.length === 0) return self.skipWaiting(); // gjatë zhvillimit
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll([SHELL, ...ASSETS].map((url) => new Request(url, { cache: 'reload' }))))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Mbahet edhe versioni i mëparshëm: skedat ende të hapura mund të kërkojnë pjesë të tij
      const old = (await caches.keys()).filter((k) => k.startsWith(PREFIX) && k !== CACHE);
      await Promise.all(old.slice(0, -1).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data?.type === 'VERSION') event.ports[0]?.postMessage(VERSION);
});

// Faqja: së pari rrjeti (që përdoruesit të marrin gjithmonë versionin e ri), pas 3 s ose pa internet kopja e ruajtur
const openPage = async (request) => {
  const cached = () => caches.match(SHELL, { cacheName: CACHE });
  try {
    const response = await Promise.race([fetch(request), new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), HTML_TIMEOUT_MS))]);
    return response.ok ? response : (await cached()) || response;
  } catch {
    return (await cached()) || fetch(request);
  }
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') event.respondWith(openPage(request));
  // Skedarët me hash në emër nuk ndryshojnë kurrë
  else if (url.pathname.startsWith('/assets/')) event.respondWith(caches.match(request).then((hit) => hit || fetch(request)));
  else if (ASSETS.includes(url.pathname)) event.respondWith(fetch(request).catch(() => caches.match(request)));
});

// Android/Chrome: shfletuesi na zgjon kur kthehet interneti. Dërgimin e bën faqja (ajo ka sesionin dhe çelësin).
self.addEventListener('sync', (event) => {
  if (event.tag !== 'kalkulimi-sync') return;
  event.waitUntil(self.clients.matchAll({ type: 'window' }).then((windows) => windows.forEach((w) => w.postMessage({ type: 'SYNC' }))));
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Kalkulimi', {
      body: data.body || '',
      tag: data.tag,
      lang: 'sq',
      data: { url: data.url || '/' }
    })
  );
});

// Klikimi i njoftimit: fokuson skedën e hapur dhe e çon te ekrani përkatës, ose hap një të re
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin);
  const url = target.origin === self.location.origin ? target.href : self.location.origin;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => w.url.startsWith(self.location.origin));
      if (!open) return self.clients.openWindow(url);
      open.postMessage({ type: 'OPEN', screen: new URL(url).searchParams.get('screen') });
      return open.focus();
    })
  );
});
