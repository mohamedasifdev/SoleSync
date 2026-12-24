# SoleSync

**AI-Powered Smart Footwear Retail Intelligence Platform**. _Every Step. Perfectly Synced._

Phase 1: marketing landing page.

## Stack

Next.js 16 (App Router, Cache Components), TypeScript, Tailwind CSS v4, Lucide React, Framer Motion (UI motion), GSAP with ScrollTrigger (hero intro and the scroll-driven tagline).

## Scripts

```bash
npm run dev     # http://localhost:3000
npm run build
npm start
npm run lint
```

## Structure

```
src/
  app/                    layout, landing page, globals.css (design tokens), icon.svg,
                          opengraph-image.png (+ .alt.txt), privacy/terms placeholders
  components/
    layout/               Navbar (active section indicator), Footer, HalftoneWordmark (canvas), LegalPlaceholder
    sections/             Hero, HeroIntro (GSAP), DashboardPreview, Features, TaglineReveal (GSAP ScrollTrigger),
                          HowItWorks, AIIntelligence, SoleScan, CallToAction
    showcase/             ShoeShowcase (product spotlight: tilt, float, light sweep)
    dashboard/            RevenueChart, SizeInventoryChart (SVG, no chart library)
    ui/                   Button, Container, SectionHeading, Logo, Reveal, Toast, AuthButton, DemoBadge, HeroBackdrop
  hooks/                  useElementWidth
  lib/                    site.ts (nav, brand copy, beta offer), demo-data.ts, format.ts, halftone.ts, cn.ts
design/                   solesync-runner.svg: source artwork for the earlier shoe render
public/images/            solesync-shoe.png: hero product image; solescan-scanner.webp: SoleScan device
                          (lossless WebP). next/image serves resized AVIF/WebP for both.
```

## Notes

- **Theme:** colours, radii, shadows and the `--ease-fluid` curve are Tailwind `@theme` tokens in `src/app/globals.css`.
  Spacing and type use the Tailwind scale; arbitrary sizes are avoided.
- **Motion:** the hero intro pre-hides `[data-intro]` elements only when JavaScript runs (a `.js` class set in the head),
  with a CSS fallback that reveals them after 3s. All motion respects `prefers-reduced-motion`.
- **Text and hover motion:** the hero headline and section headings split into words with GSAP SplitText
  (`SplitHeading`, `HeroIntro`), labelled with their full text for screen readers. `Cursor.tsx` draws the
  custom cursor (mouse pointers only) and drives the magnetic buttons (`data-magnetic`) and the card glow
  (`data-spotlight`). Card lift and icon tilt are the `card-hover` and `icon-tilt` styles in `globals.css`.
- **Demo data:** the dashboard preview reads `src/lib/demo-data.ts` and is labelled "Demo data" in the UI.
- **Offer:** the CTA copy ("Join early access", "Free during the beta. No card needed.") lives in `site.offer`.
- **Auth placeholders:** Login, Get Started and Join early access show a toast (`src/components/ui/AuthButton.tsx`) until the auth phase.
- **Assets:** the shoe and SoleScan scanner images were supplied by the SoleSync team. No stock or third-party product imagery is used.
- **Before launch:** replace the placeholder contact email in `src/lib/site.ts`, and set `metadataBase` in
  `src/app/layout.tsx` to the real domain so Open Graph URLs resolve absolutely.
