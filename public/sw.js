// DiDa Score service worker: app shell offline, network-first for data, cache-first for logos.
const SHELL = 'dida-shell-v2';
const IMG = 'dida-img-v1';
const DATA = 'dida-data-v2';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['./', './index.html', './icon.svg', './manifest.webmanifest'])));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => ![SHELL, IMG, DATA].includes(k)).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// ESPN serves the same JSON from two hosts with different edge rules; if one refuses (e.g. an
// Akamai 403, which reaches the page without a CORS header), ask the other before using the cache.
const ESPN_HOSTS = ['site.api.espn.com', 'site.web.api.espn.com'];

async function espnData(req, url) {
  const other = new URL(url);
  other.hostname = ESPN_HOSTS.find((h) => h !== url.hostname);
  for (const u of [req.url, other.toString()]) {
    try {
      const res = await fetch(u, { mode: 'cors', credentials: 'omit' });
      if (res.ok) {
        const c = await caches.open(DATA);
        c.put(req, res.clone());
        return res;
      }
      if (res.status === 404) return res;
    } catch {
      /* network error or refused: try the next host */
    }
  }
  // Both hosts failed (429/5xx/offline): fall back to the last good copy if there is one.
  return (await caches.match(req)) || Response.error();
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.hostname.endsWith('espncdn.com')) {
    e.respondWith(
      caches.open(IMG).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') c.put(req, res.clone());
        return res;
      })
    );
    return;
  }

  if (ESPN_HOSTS.includes(url.hostname)) {
    e.respondWith(espnData(req, url));
    return;
  }

  if (url.origin === self.location.origin) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) caches.open(SHELL).then((c) => c.put(req, res.clone()));
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || caches.match('./index.html')))
    );
  }
});
