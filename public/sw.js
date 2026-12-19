// Keeps the app working on a weak signal, shows push notifications sent by
// the backend, and opens the app on the right tab when one is tapped.

// ---------- Offline ----------
//
// The app's files are kept on install (the build's manifest lists them all,
// lazy screens included), the page itself whenever it loads, the timetable
// and shelter list as they're used, and the map tiles last seen. The data
// lists keep their own last copy in the page (see src/lib/live.tsx).

const SHELL = 'sb-shell-v2';
const TILES = 'sb-tiles-v1';
const MAX_TILES = 600;

async function keepShell() {
  const cache = await caches.open(SHELL);
  // The night shelters and the timetable's index travel with the app (about 700 KB).
  await cache.addAll(['/', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.png', '/shelters.json', '/rail/index.json', '/rail/stations.json']).catch(() => undefined);
  try {
    const manifest = await (await fetch('/asset-manifest.json', { cache: 'no-store' })).json();
    const files = new Set();
    for (const entry of Object.values(manifest)) {
      files.add(`/${entry.file}`);
      for (const f of [...(entry.css ?? []), ...(entry.assets ?? [])]) files.add(`/${f}`);
    }
    await cache.addAll([...files]);
  } catch {
    // No manifest (the dev server): files are kept as they load instead.
  }
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(keepShell());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = [SHELL, TILES];
      await Promise.all((await caches.keys()).filter((k) => !keep.includes(k)).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

const put = async (name, req, res) => {
  if (res && (res.ok || res.type === 'opaque')) await (await caches.open(name)).put(req, res);
};

/** Drop the oldest tiles beyond the cap. */
async function trimTiles() {
  const cache = await caches.open(TILES);
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_TILES)).map((k) => cache.delete(k)));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // The page: the network when there is one, the kept copy when not.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          event.waitUntil(put(SHELL, '/', res.clone()));
          return res;
        })
        .catch(async () => (await caches.match('/', { ignoreVary: true })) ?? Response.error()),
    );
    return;
  }

  // Map tiles: the kept one first, so a known map draws with no signal.
  if (url.hostname === 'server.arcgisonline.com') {
    event.respondWith(
      (async () => {
        const hit = await caches.match(req, { ignoreVary: true });
        if (hit) return hit;
        const res = await fetch(req);
        event.waitUntil(put(TILES, req, res.clone()).then(trimTiles));
        return res;
      })(),
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Built files never change under the same name.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      (async () => {
        const hit = await caches.match(req, { ignoreVary: true });
        if (hit) return hit;
        const res = await fetch(req);
        event.waitUntil(put(SHELL, req, res.clone()));
        return res;
      })(),
    );
    return;
  }

  // Timetable, shelters and icons: the kept copy at once, refreshed behind it.
  if (/^\/(rail\/|shelters\.json|icons\/|favicon\.svg|manifest\.webmanifest)/.test(url.pathname)) {
    event.respondWith(
      (async () => {
        const hit = await caches.match(req, { ignoreVary: true });
        const fresh = fetch(req).then(async (res) => {
          await put(SHELL, req, res.clone());
          return res;
        });
        if (hit) {
          event.waitUntil(fresh.catch(() => undefined));
          return hit;
        }
        return fresh;
      })(),
    );
  }
});

// ---------- Notifications ----------

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Snowbear', {
      body: data.body || '',
      tag: data.tag,
      renotify: Boolean(data.tag),
      icon: '/favicon.svg',
      badge: '/favicon.svg',
      data: { url: data.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin);
  const tab = url.searchParams.get('tab');
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const here = open.find((c) => new URL(c.url).origin === self.location.origin);
      if (here) {
        await here.focus();
        if (tab) here.postMessage({ type: 'open-tab', tab });
        return;
      }
      await self.clients.openWindow(url.href);
    })(),
  );
});
