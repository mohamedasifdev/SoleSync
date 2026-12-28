import type { NextConfig } from "next";

// Names this build for the service worker's caches, so each deployment ships a
// new worker and old cached files are cleared.
const buildVersion = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ?? Date.now().toString(36);

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  env: { SOLESYNC_BUILD: buildVersion },
  // Reads its own data files at run time, so it must not be bundled.
  serverExternalPackages: ["pdfkit"],
  // Fonts drawn into PDFs, read from disk by src/lib/receipts/pdf.ts.
  outputFileTracingIncludes: { "/**": ["./assets/fonts/*.ttf"] },
  async headers() {
    return [
      {
        // Customers' bills: listed by no search engine, and their address passed to no other site.
        source: "/r/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
        ],
      },
      {
        source: "/fonts/:file*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        // The picture search model. Its name changes with its version.
        source: "/models/:file*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'; connect-src 'self' https://res.cloudinary.com" },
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
