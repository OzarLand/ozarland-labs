/** Keeps the client in the browser, so that the second visit does not download it again. */
export {};
declare const self: ServiceWorkerGlobalScope;
/** Folder of the current client, written by the build: its name changes with its content. */
declare const RUNTIME: string;

const PREFIX = 'ozarland-labs-runtime-';
const CACHE = PREFIX + RUNTIME;

self.addEventListener('install', () => void self.skipWaiting());

self.addEventListener('activate', (event) => {
  const clean = async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  };
  event.waitUntil(clean());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(`${self.registration.scope}runtime/${RUNTIME}/`)) return;
  const answer = async () => {
    const cache = await caches.open(CACHE);
    const kept = await cache.match(request.url);
    if (kept) return kept;
    const received = await fetch(request);
    if (received.ok) event.waitUntil(cache.put(request.url, received.clone()));
    return received;
  };
  event.respondWith(answer());
});
