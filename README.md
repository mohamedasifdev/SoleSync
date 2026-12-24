# SoleSync

**AI-Powered Smart Footwear Retail Intelligence Platform**. _Every Step. Perfectly Synced._

Phase 1: marketing landing page. Phase 2: authentication.

## Stack

Next.js 16 (App Router, Cache Components), TypeScript, Tailwind CSS v4, Lucide React, Framer Motion (UI motion), GSAP with ScrollTrigger (hero intro and the scroll-driven tagline).
Auth: Auth.js v5 (`next-auth@beta`), Google OAuth, MongoDB with Mongoose, bcrypt, Zod, Resend.

## Setup

```bash
npm install
cp .env.example .env.local   # then fill in the values
npm run dev
```

You need MongoDB (local or Atlas) and an `AUTH_SECRET` (`npx auth secret`). Google sign-in and Resend are
optional in development: without Google keys the Google button is disabled, and without `RESEND_API_KEY`
emails (verification, reset) are printed to the dev server console. Both are required in production.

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
  app/                    layout, landing page, globals.css (design tokens), icon.png + apple-icon.png (from the logo),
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
public/images/            solesync-logo.png + solesync-logo-light.png (for dark surfaces);
                          solesync-shoe.png: hero product image; solescan-scanner.webp: SoleScan device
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

## Authentication (Phase 2)

**Routes:** `/login`, `/signup`, `/verify-email`, `/forgot-password`, `/reset-password`, `/link-account`,
`/auth/error`, and the protected `/onboarding` (temporary shop setup) and `/dashboard` (placeholder).
`/auth/continue` routes a signed-in user by onboarding status (used after Google sign-in).

**Code:** `src/auth.ts` (Auth.js config), `src/proxy.ts` (route guard), `src/app/actions/auth.ts` (server
actions), `src/lib/auth/*` (validation, tokens, rate limiting, passwords, Google linking, session DAL),
`src/lib/email.ts`, `src/models/*` (User, AuthToken, RateLimit), `src/components/auth/*` (forms and layout).

**Security decisions**

- **Sessions:** encrypted JWT in an HTTP-only, SameSite=Lax cookie (Secure over HTTPS). Credentials sign-in
  requires JWT sessions in Auth.js. Each session carries the user's `sessionVersion`; it is re-checked against
  the database at least once a minute, so "Sign out on all devices" and password resets revoke every session.
- **Remember me:** checked = 30 days, unchecked = 12 hours (enforced server-side in the token).
- **Passwords:** bcrypt (cost 12), 8 to 72 characters with a letter and a number. Unknown emails are compared
  against a dummy hash so response time does not reveal whether an account exists.
- **Tokens:** 32 random bytes, stored only as SHA-256 hashes, single use (atomic delete on use), expiring:
  verification 24 h, reset 1 h, Google link 15 min. Issuing a new one revokes older ones.
- **Link scanners:** verification and reset links open a page with a confirm button; nothing is consumed on GET.
- **No account enumeration:** sign up, forgot password and resend verification answer identically for known
  and unknown emails; emails are sent after the response. Registering an existing address emails its owner.
  Login only says "verify your email" after the password was correct.
- **Rate limiting:** per IP and per email, stored in MongoDB (works across instances). Limits are in
  `src/lib/auth/rate-limit.ts`. Behind a proxy that does not set `X-Forwarded-For`, per-IP limits fall back to
  one shared bucket; per-email limits still apply.
- **Google linking:** only Google-verified emails are accepted. A verified SoleSync account is never linked
  silently: the user confirms its password on `/link-account`. An unverified registration is taken over by the
  Google owner (its unproven password is removed). An email linked to a different Google account is refused.
- **Redirects:** `callbackUrl` accepts same-site paths only. Email links use `APP_URL`, never the Host header.
- **Validation:** Zod schemas shared by forms and server actions; server actions always re-validate.

**Google OAuth setup:** create an OAuth client (Web application) in Google Cloud Console, add
`{APP_URL}/api/auth/callback/google` as an authorized redirect URI, and set `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET`.
