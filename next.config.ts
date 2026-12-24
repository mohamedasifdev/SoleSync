import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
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
