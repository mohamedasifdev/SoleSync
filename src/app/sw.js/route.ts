/**
 * The service worker, served from the site root so its scope is the whole app.
 * It is generated per build: the build version in the cache names makes every
 * deployment ship a new worker, which replaces the offline screen and clears
 * caches left by the previous release.
 *
 * What it stores (and what it never stores):
 * - Cached: content-hashed build files (/_next/static), app icons, the launch
 *   mark, receipt fonts and the offline screen. All public, identical for
 *   every visitor. The offline screen opens an offline counter's own database
 *   (IndexedDB) after its PIN; none of that data passes through here.
 * - Small product pictures, only the ones a prepared offline counter saved
 *   itself, in a cache per shop that is deleted with the counter.
 * - Never cached: pages, server actions, RSC payloads, /api (auth included),
 *   other images. These always go to the network, so nothing private,
 *   per-tenant or per-user ever lands in a shared cache.
 */

const VERSION = process.env.SOLESYNC_BUILD ?? "dev";

const source = String.raw`
const VERSION = ${JSON.stringify(VERSION)};
const STATIC_CACHE = "solesync-static-" + VERSION;
const SHELL_CACHE = "solesync-shell-" + VERSION;
const OFFLINE_URL = "/offline";
const SHELL_FILES = ["/icons/icon-192.png", "/icons/icon-512.png", "/icons/maskable-512.png", "/pwa/launch-mark.webp"];
const PICTURES = "solesync-pictures-";
/** Exists once this browser was prepared as an offline counter. Holds nothing. */
const COUNTER = "solesync-counter";
const KEPT_FILE = /static\/(?:chunks|media)\/[\w.~/-]+\.(?:js|css|wasm)/g;
/** The engine of picture search: 15 MB, and of no use without a connection. */
const NOT_KEPT = /\/ort-wasm/;
const MAX_STATIC_ENTRIES = 300;
/** Longer than this for a first answer, and the offline screen is the better one. */
const PATIENCE = 20000;

/**
 * Stores build files and every build file they load on demand (such as the
 * camera reader), which each page packs differently. Says whether all are here.
 */
async function keepWithParts(cache, start) {
  const seen = new Set();
  let list = start;
  let complete = true;
  while (list.length && seen.size < 600) {
    const next = [];
    await Promise.all(
      list.map(async (url) => {
        if (seen.has(url) || NOT_KEPT.test(url)) return;
        seen.add(url);
        try {
          let hit = await cache.match(url);
          if (!hit) {
            hit = (await caches.match(url)) || (await fetch(url, { credentials: "omit" }));
            if (!hit.ok) throw new Error(url);
            await cache.put(url, hit.clone());
          }
          if (url.split("?")[0].endsWith(".js")) for (const m of (await hit.text()).matchAll(KEPT_FILE)) next.push("/_next/" + m[0]);
        } catch {
          complete = false;
        }
      }),
    );
    list = next;
  }
  return complete;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // Fetched without cookies: the offline screen must never carry anyone's data.
      const res = await fetch(OFFLINE_URL, { credentials: "omit", cache: "reload" });
      if (!res.ok) throw new Error("offline page unavailable");
      const html = await res.clone().text();
      await cache.put(OFFLINE_URL, res);
      const keep = (url) => cache.add(new Request(url, { credentials: "omit" }));
      // Scripts and styles in the page, and the ones its data names. Without all of them billing would not start, so the old version stays until they are here.
      const needed = new Set();
      for (const m of html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)) needed.add(m[1].replace(/&amp;/g, "&"));
      for (const m of html.matchAll(/static\/[\w./~-]+\.(?:js|css)(?:\?[\w=.-]+)?/g)) needed.add("/_next/" + m[0]);
      await Promise.all([...needed].map(keep));
      const extra = new Set(SHELL_FILES);
      for (const css of [...needed].filter((u) => u.includes(".css"))) {
        const text = await (await cache.match(css)).text();
        for (const m of text.matchAll(/url\(["']?([^"')]+)["']?\)/g)) if (!m[1].startsWith("data:")) extra.add(new URL(m[1], new URL(css, self.location.origin)).pathname);
      }
      await Promise.all([...extra].map((url) => keep(url).catch(() => undefined)));
      // After an update a counter is as ready as before, without being prepared again.
      if (await caches.has(COUNTER)) await keepWithParts(cache, [...needed]);
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([STATIC_CACHE, SHELL_CACHE]);
      for (const name of await caches.keys()) if (name.startsWith("solesync-") && name !== COUNTER && !name.startsWith(PICTURES) && !keep.has(name)) await caches.delete(name);
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
  // An offline counter names the build files it needs later, such as the camera reader. Public files only.
  if (event.data && event.data.type === "KEEP" && Array.isArray(event.data.urls)) {
    event.waitUntil(
      (async () => {
        await caches.open(COUNTER);
        const cache = await caches.open(SHELL_CACHE);
        const page = await cache.match(OFFLINE_URL);
        const shell = page ? [...(await page.text()).matchAll(KEPT_FILE)].map((m) => "/_next/" + m[0]) : [];
        const named = event.data.urls.filter((u) => typeof u === "string" && /^\/(?:_next\/static|fonts)\//.test(u)).slice(0, 400);
        const ok = await keepWithParts(cache, [...new Set([...shell, ...named])]);
        if (event.ports[0]) event.ports[0].postMessage({ ok: ok && shell.length > 0 });
      })(),
    );
  }
});

// Chrome and Edge: the connection is back. Pages that are open do the work; this worker holds no bills.
self.addEventListener("sync", (event) => {
  if (event.tag !== "solesync-bills") return;
  event.waitUntil(self.clients.matchAll({ type: "window" }).then((list) => list.forEach((c) => c.postMessage({ type: "SYNC" }))));
});

/** Without a connection every page leads to the offline screen, which remembers where the person was going. */
async function offlineScreen(url) {
  const page = await caches.match(OFFLINE_URL, { cacheName: SHELL_CACHE });
  if (!page) return new Response("You are offline.", { status: 503, headers: { "Content-Type": "text/plain" } });
  if (url.pathname === OFFLINE_URL) return page;
  return Response.redirect(OFFLINE_URL + "?from=" + encodeURIComponent(url.pathname + url.search), 302);
}

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_STATIC_ENTRIES; i++) await cache.delete(keys[i]);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Product pictures a counter saved for itself. One size serves for every place the counter shows them.
  if (url.origin === "https://res.cloudinary.com" && req.destination === "image") {
    event.respondWith(
      (async () => {
        const saved = async (u) => {
          for (const name of await caches.keys()) {
            if (!name.startsWith(PICTURES)) continue;
            const hit = await caches.match(u, { cacheName: name, ignoreVary: true });
            if (hit) return hit;
          }
        };
        const hit = await saved(req.url);
        if (hit) return hit;
        try {
          return await fetch(req);
        } catch (error) {
          const other = await saved(req.url.replace(/w_\d+,h_\d+/, "w_112,h_112"));
          if (other) return other;
          throw error;
        }
      })(),
    );
    return;
  }
  if (url.origin !== self.location.origin) return;

  // Pages: always from the network. Offline, show the offline screen. Never stored.
  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const load = (async () => (await event.preloadResponse) || (await fetch(req)))();
          const res = await Promise.race([load, new Promise((_, no) => setTimeout(() => no(new Error("too slow")), PATIENCE))]);
          // The server behind the address is down: the same as no connection.
          return [502, 503, 504].includes(res.status) ? await offlineScreen(url) : res;
        } catch {
          return offlineScreen(url);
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

  // Receipt fonts: the stored copy if there is one.
  if (url.pathname.startsWith("/fonts/")) {
    event.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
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
