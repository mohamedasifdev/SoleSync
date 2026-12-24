/**
 * The service worker, served from the site root so its scope is the whole app.
 * It is generated per build: the build version in the cache names makes every
 * deployment ship a new worker, which replaces the offline screen and clears
 * caches left by the previous release.
 *
 * What it stores (and what it never stores):
 * - Cached: content-hashed build files (/_next/static), app icons, the launch
 *   mark and the offline screen. All public, identical for every visitor.
 * - Never cached: pages, server actions, RSC payloads, /api (auth included),
 *   images from other origins. These always go to the network, so nothing
 *   private, per-tenant or per-user ever lands in a shared cache.
 */

const VERSION = process.env.SOLESYNC_BUILD ?? "dev";

const source = String.raw`
const VERSION = ${JSON.stringify(VERSION)};
const STATIC_CACHE = "solesync-static-" + VERSION;
const SHELL_CACHE = "solesync-shell-" + VERSION;
const OFFLINE_URL = "/offline";
const SHELL_FILES = ["/icons/icon-192.png", "/icons/icon-512.png", "/icons/maskable-512.png", "/pwa/launch-mark.webp"];
const MAX_STATIC_ENTRIES = 300;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // Fetched without cookies: the offline screen must never carry anyone's data.
      const res = await fetch(OFFLINE_URL, { credentials: "omit", cache: "reload" });
      if (!res.ok) throw new Error("offline page unavailable");
      const html = await res.clone().text();
      await cache.put(OFFLINE_URL, res);
      const assets = new Set(SHELL_FILES);
      for (const m of html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)) assets.add(m[1].replace(/&amp;/g, "&"));
      await Promise.all([...assets].map((url) => cache.add(new Request(url, { credentials: "omit" })).catch(() => undefined)));
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([STATIC_CACHE, SHELL_CACHE]);
      for (const name of await caches.keys()) if (name.startsWith("solesync-") && !keep.has(name)) await caches.delete(name);
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_STATIC_ENTRIES; i++) await cache.delete(keys[i]);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Pages: always from the network. Offline, show the offline screen. Never stored.
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const preloaded = await event.preloadResponse;
          if (preloaded) return preloaded;
          return await fetch(req);
        } catch {
          const offline = await caches.match(OFFLINE_URL, { cacheName: SHELL_CACHE });
          return offline || new Response("You are offline.", { status: 503, headers: { "Content-Type": "text/plain" } });
        }
      })(),
    );
    return;
  }

  // Build output is content-hashed and public: cache first.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      (async () => {
        const hit = await caches.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok && res.type === "basic") {
          const cache = await caches.open(STATIC_CACHE);
          await cache.put(req, res.clone());
          trim(cache);
        }
        return res;
      })(),
    );
    return;
  }

  // App icons and the launch mark: serve the stored copy, refresh it in the background.
  if (SHELL_FILES.includes(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        const hit = await cache.match(req);
        const refresh = fetch(req).then((res) => (res.ok ? cache.put(req, res.clone()).then(() => res) : res));
        if (hit) {
          event.waitUntil(refresh.catch(() => undefined));
          return hit;
        }
        return refresh;
      })(),
    );
  }
  // Everything else (server actions, RSC data, /api, auth): untouched, straight to the network.
});
`;

export function GET() {
  return new Response(source, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "no-cache, no-store, must-revalidate",
      "Service-Worker-Allowed": "/",
    },
  });
}
