import type { NextConfig } from "next";

// Names this build for the service worker's caches, so each deployment ships a
// new worker and old cached files are cleared.
const buildVersion = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ?? Date.now().toString(36);

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  env: { SOLESYNC_BUILD: buildVersion },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
  partialPrefetching: true,
  experimental: {
    // forbidden() / forbidden.tsx for 403 access-denied pages.
    authInterrupts: true,
    // Logo uploads go through a server action; logos are capped at 2 MB, the
    // form adds a little overhead on top.
    serverActions: { bodySizeLimit: "3mb" },
  },
  images: {
    // Shop logos are served from Cloudinary.
    remotePatterns: [{ protocol: "https", hostname: "res.cloudinary.com", pathname: "/**" }],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
