/* استوديو ليجي — offline shell */
const BUILD = '1';
const CACHE = 'lege-ai-beat-' + BUILD;
const SCOPE = new URL(self.registration.scope);
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.webmanifest',
  './app-icon.svg',
  './lege-icon-192.png',
  './lege-icon-512.png',
  './src/app.js',
  './src/analyze.js',
  './src/arrange.js',
  './src/dsp.js',
  './src/worker.js',
];
const LOOPS = [
  './loops/drums-main.wav',
  './loops/hats.wav',
  './loops/bass-sub.wav',
  './loops/keys-melody.wav',
  './loops/pluck-melody.wav',
  './loops/pad-chords.wav',
];
const SHELL_PATHS = SHELL.map((p) => new URL(p, SCOPE).pathname);
const abs = (p) => new URL(p, SCOPE).href;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(SHELL.map((p) => fetch(new Request(abs(p), { cache: 'reload' }))
      .then((r) => (r && r.ok ? c.put(abs(p), r) : null))
      .catch(() => null)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })().then(() => { warmLoops(); }));
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin && url.pathname.endsWith('/sw.js')) return;
  if (url.origin !== location.origin) return;

  if (req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
    e.respondWith(networkFirst(req, abs('./index.html')));
    return;
  }
  if (SHELL_PATHS.indexOf(url.pathname) >= 0) {
    e.respondWith(cacheFirst(req));
    return;
  }
  e.respondWith(networkFirst(req, req));
});

async function cacheFirst(req) {
  const c = await caches.open(CACHE);
  const hit = await c.match(req, { ignoreSearch: true });
  if (hit) {
    fetch(req).then((r) => { if (r && r.ok) c.put(req, r.clone()); }).catch(() => { });
    return hit;
  }
  try {
    const r = await fetch(req);
    if (r && r.ok) c.put(req, r.clone()).catch(() => { });
    return r;
  } catch (err) {
    const again = await c.match(req, { ignoreSearch: true });
    if (again) return again;
    throw err;
  }
}

async function networkFirst(req, fallback) {
  const c = await caches.open(CACHE);
  try {
    const r = await Promise.race([
      fetch(req, { cache: 'no-store' }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 3000)),
    ]);
    if (r && r.ok) c.put(req, r.clone()).catch(() => { });
    return r;
  } catch (err) {
    const hit = (await c.match(fallback, { ignoreSearch: true })) || (await c.match(req, { ignoreSearch: true }));
    if (hit) return hit;
    throw err;
  }
}

// keep the built-in loop library available offline
async function warmLoops() {
  try {
    const c = await caches.open(CACHE);
    for (const p of LOOPS) {
      const u = abs(p);
      if (await c.match(u)) continue;
      try {
        const r = await fetch(new Request(u, { cache: 'reload' }));
        if (r && r.ok) await c.put(u, r);
      } catch (err) { }
    }
  } catch (err) { }
}
