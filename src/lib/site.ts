export const site = {
  name: "SoleSync",
  tagline: "Every Step. Perfectly Synced.",
  description:
    "SoleSync is the retail intelligence platform built for footwear stores: billing, size-wise inventory, multi-branch analytics, AI insights and SoleScan scanning in one workspace.",
  /** Current offer and its risk reversal (shown beside primary CTAs). */
  offer: {
    cta: "Join early access",
    assurance: "Free during the beta. No card needed.",
  },
  // Placeholder contact details: replace before launch.
  contactEmail: "hello@solesync.app",
} as const;

export type NavLink = { label: string; href: string };

export const navLinks: NavLink[] = [
  { label: "Home", href: "#home" },
  { label: "Features", href: "#features" },
  { label: "How It Works", href: "#how-it-works" },
  { label: "AI Intelligence", href: "#ai-intelligence" },
  { label: "SoleScan", href: "#solescan" },
  { label: "Contact", href: "#contact" },
];
