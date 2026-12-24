// Service worker for FreeAPIs: network-first for HTML and data.js, cache-first for static assets
const CACHE = 'freeapis-v11';
const CORE = [
  './', './index.html', './urlsafe.js', './data.js', './fonts.css', './page.css',
  './manifest.webmanifest', './icon.svg', './recipes.html', './rating.html', './changes.html',
  './legal.html',
  './fonts/inter-cyrillic-ext.woff2', './fonts/inter-cyrillic.woff2', './fonts/inter-latin-ext.woff2', './fonts/inter-latin.woff2',
  './fonts/jetbrains-mono-cyrillic-ext.woff2', './fonts/jetbrains-mono-cyrillic.woff2', './fonts/jetbrains-mono-latin-ext.woff2', './fonts/jetbrains-mono-latin.woff2',
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()).catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function putCache(req, resp) {
  if (resp && resp.ok) {
    const cl = resp.clone();
    caches.open(CACHE).then(c => c.put(req, cl)).catch(() => {});
  }
  return resp;
}

function offlineResponse() {
  return new Response('Offline', { status: 503, statusText: 'Offline', headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // external provider links go straight to network

  const pathname = url.pathname;
  const isHTML = req.mode === 'navigate' || (req.headers.get('accept') || '').indexOf('text/html') !== -1 || pathname === '/' || pathname.endsWith('/') || pathname.endsWith('.html');
  const isData = pathname.endsWith('/data.js');

  if (isHTML || isData) {
    // Network-first so fresh HTML and catalog data show up on the first load.
    e.respondWith(
      fetch(req).then(resp => putCache(req, resp)).catch(() =>
        caches.match(req, { ignoreSearch: true }).then(cached => {
          if (cached) return cached;
          if (isHTML) return caches.match('./index.html').then(fallback => fallback || offlineResponse());
          return offlineResponse(); // never return index.html for a script request
        })
      )
    );
    return;
  }

  // Static assets (css, icons, sw, images, provider-independent files): cache-first with background refresh.
  e.respondWith(
    caches.match(req).then(cached => {
      const network = fetch(req).then(resp => putCache(req, resp)).catch(() => null);
      if (cached) { network; return cached; }
      return network.then(resp => resp || offlineResponse());
    })
  );
});
