import type { MetadataRoute } from "next";
import { site } from "@/lib/site";

/**
 * Web app manifest. The installed app opens the workspace, which sends a
 * signed-in member to their shop and everyone else to the login page.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: site.name,
    short_name: site.name,
    description: site.description,
    start_url: "/workspace?source=pwa",
    scope: "/",
    display: "standalone",
    orientation: "any",
    // Matches the launch screen so the system splash and ours read as one moment.
    background_color: "#072319",
    theme_color: "#0c3427",
    categories: ["business", "productivity", "shopping"],
    lang: "en-IN",
    dir: "ltr",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
