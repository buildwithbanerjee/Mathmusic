const CACHE = 'mathmusic-shell-__MATHMUSIC_CACHE_VERSION__';
const SCOPE_URL = self.registration.scope;
const INDEX_URL = new URL('./index.html', SCOPE_URL).href;
const APP_URL = new URL('./', SCOPE_URL).href;

async function precacheBuiltAssets(cache) {
  const response = await fetch(APP_URL, { cache: 'reload' });
  if (!response.ok) throw new Error('Could not precache the Mathmusic app shell.');
  const html = await response.clone().text();
  await cache.put(APP_URL, response.clone());
  await cache.put(INDEX_URL, new Response(html, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  }));
  const assets = new Set([INDEX_URL, new URL('./manifest.webmanifest', SCOPE_URL).href]);
  const assetPattern = /(?:src|href)="([^"]+\.(?:js|css)(?:\?[^"]*)?)"/g;
  for (const match of html.matchAll(assetPattern)) assets.add(new URL(match[1], APP_URL).href);
  await Promise.all([...assets].map(async url => {
    try {
      const asset = await fetch(url, { cache: 'reload' });
      if (asset.ok) await cache.put(url, asset);
    } catch {
      // A missing optional asset must not prevent the app shell from installing.
    }
  }));
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await precacheBuiltAssets(cache);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('mathmusic-shell-') && key !== CACHE)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(CACHE);
          await cache.put(request, response.clone());
          await cache.put(INDEX_URL, response.clone());
        }
        return response;
      } catch {
        return (await caches.match(request)) || (await caches.match(INDEX_URL)) ||
          (await caches.match(APP_URL)) || Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(request, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response.ok) {
        const cache = await caches.open(CACHE);
        await cache.put(request, response.clone());
      }
      return response;
    } catch {
      return (await caches.match(request, { ignoreSearch: true })) || Response.error();
    }
  })());
});
