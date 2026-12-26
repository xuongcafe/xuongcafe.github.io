const CACHE_NAME = "pgh-static-runam-pwa-offline-v13-20261226";
const APP_ROOT_URL = new URL("./", self.location.href);
const APP_ROOT_PATH = APP_ROOT_URL.pathname;
const APP_INDEX_URL = new URL("index.html", APP_ROOT_URL).href;
const ACTIVE_POINTER_CACHE = "pgh-active-version-pointer";
const ACTIVE_POINTER_URL = new URL("__pgh_active_cache__", APP_ROOT_URL).href;
const APP_SHELL = [
  "./",
  "./index.html",
  "./offline-storage.js",
  "./app.js?v=runam-app-20261226-pwa-offline-v13",
  "./history-migration-worker.js",
  "./setup.html",
  "./manifest.webmanifest",
  "./version-history.json",
  "./vendor/react.production.min.js",
  "./vendor/react-dom.production.min.js",
  "./vendor/jsQR.js",
  "./vendor/qrcode.js",
  "./vendor/qrcode_UTF8.js",
  "./vendor/html2pdf.bundle-0.10.1.min.js",
  "./icons/favicon.png",
  "./icons/apple-touch-icon.png",
].map(path => new URL(path, APP_ROOT_URL).href);

function normalizeResponse(response) {
  if (!response || !response.redirected) return response;
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  headers.delete("transfer-encoding");
  headers.delete("location");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function cacheOne(cache, path) {
  const url = new URL(path, APP_ROOT_URL).href;
  try {
    const response = await fetch(url, { cache: "reload", redirect: "follow" });
    if (response.ok) await cache.put(url, normalizeResponse(response));
  } catch (error) {
    // Keep the previously approved offline release usable if an optional asset is unavailable.
  }
}

async function getActiveCacheName() {
  const pointer = await caches.open(ACTIVE_POINTER_CACHE);
  const response = await pointer.match(ACTIVE_POINTER_URL);
  if (response) {
    const name = (await response.text()).trim();
    if (name && await caches.has(name)) return name;
  }
  return null;
}

async function setActiveCacheName(name) {
  const pointer = await caches.open(ACTIVE_POINTER_CACHE);
  await pointer.put(ACTIVE_POINTER_URL, new Response(name, {
    headers: { "content-type": "text/plain; charset=utf-8" }
  }));
}

async function activeCache() {
  const name = await getActiveCacheName();
  return caches.open(name || CACHE_NAME);
}

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all([APP_INDEX_URL, ...APP_SHELL].map(path => cacheOne(cache, path)));
    if (!await cache.match(APP_INDEX_URL)) throw new Error("RUNAM index could not be cached.");
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    let approved = await getActiveCacheName();
    if (!approved) {
      const previous = (await caches.keys()).filter(name => name.startsWith("pgh-static-") && name !== CACHE_NAME);
      approved = previous[0] || CACHE_NAME;
      await setActiveCacheName(approved);
    }
    await self.clients.claim();
    // Notify already-open PWA clients that a staged release is available.
    if (approved !== CACHE_NAME) {
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of clients) {
        client.postMessage({ type: "RUNAM_UPDATE_AVAILABLE", version: CACHE_NAME });
      }
    }
  })());
});

async function cacheFirst(request) {
  const cache = await activeCache();
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) return cached;
  const staged = await (await caches.open(CACHE_NAME)).match(request, { ignoreSearch: true });
  if (staged) return staged;
  try {
    const response = await fetch(request, { cache: "no-cache", redirect: "follow" });
    const safe = normalizeResponse(response);
    if (safe.ok) await cache.put(request, safe.clone());
    return safe;
  } catch (error) {
    return new Response("", { status: 504, statusText: "Offline asset unavailable" });
  }
}

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin ||
      !url.pathname.startsWith(APP_ROOT_PATH) || url.pathname.includes("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      const staged = await caches.open(CACHE_NAME);
      const latestIndex = await staged.match(APP_INDEX_URL);
      if (latestIndex) return latestIndex;
      const approved = await activeCache();
      const oldIndex = await approved.match(APP_INDEX_URL);
      if (oldIndex) return oldIndex;
      try {
        const response = await fetch(request, { cache: "no-cache", redirect: "follow" });
        if (!response.ok) throw new Error("Navigation request failed");
        return normalizeResponse(response);
      } catch (error) {
        return new Response("RUNAM chưa có bản offline trên thiết bị. Hãy kết nối mạng và mở ứng dụng một lần.", {
          status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      }
    })());
    return;
  }

  if (url.pathname.endsWith("/version-history.json")) {
    event.respondWith((async () => {
      try {
        const response = await fetch(request, { cache: "no-store", redirect: "follow" });
        if (response.ok) {
          const safe = normalizeResponse(response);
          await (await caches.open(CACHE_NAME)).put(new URL("./version-history.json", APP_ROOT_URL).href, safe.clone());
          return safe;
        }
      } catch (error) {}
      const approved = await activeCache();
      return await approved.match(request, { ignoreSearch: true }) ||
        await (await caches.open(CACHE_NAME)).match(request, { ignoreSearch: true }) ||
        new Response("{}", { status: 503, headers: { "Content-Type": "application/json" } });
    })());
    return;
  }

  event.respondWith(cacheFirst(request));
});

self.addEventListener("message", event => {
  const type = event.data && event.data.type;
  if (type === "RUNAM_CHECK_UPDATE") {
    event.waitUntil((async () => {
      const approved = await getActiveCacheName();
      if (approved !== CACHE_NAME && event.source) {
        event.source.postMessage({ type: "RUNAM_UPDATE_AVAILABLE", version: CACHE_NAME });
      }
    })());
    return;
  }
  if (type === "RUNAM_SKIP_WAITING" || type === "RUNAM_ACCEPT_ACTIVE_UPDATE") {
    event.waitUntil((async () => {
      await setActiveCacheName(CACHE_NAME);
      if (type === "RUNAM_SKIP_WAITING") await self.skipWaiting();
      else if (event.source) event.source.postMessage({ type: "RUNAM_UPDATE_ACCEPTED" });
    })());
  }
});
// Release metadata refresh: v2026.12.15.09
