const CACHE_NAME = 'soundspace-v13';
const STATIC_ASSETS = [
  '/',
  '/css/style.css',
  '/js/app.js',
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// static assets เนเธเน network-first (เนเธเนเนเธเนเธ”เนเธฅเนเธงเน€เธซเนเธเธเธฅเธ—เธฑเธเธ—เธต) เนเธเน cache เน€เธเธเธฒเธฐเธ•เธญเธเธญเธญเธเนเธฅเธเน, เธชเนเธงเธ API เธขเธดเธเธ•เธฃเธ network เน€เธชเธกเธญ
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.pathname.startsWith('/api/')) return;

  event.respondWith(
    fetch(event.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
      return res;
    }).catch(() => caches.match(event.request))
  );
});
