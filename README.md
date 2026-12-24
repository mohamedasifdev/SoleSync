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
Cloudinary is optional too: without its keys, logo upload is switched off and shops use an initials logo.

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
`/auth/error`, and the protected `/onboarding` (shop setup, see Phase 3). `/dashboard` now redirects to `/workspace`.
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

## Shop registration & branding (Phase 3)

New users with no shop are sent to `/onboarding`, a five-step setup: **Business** (shop and owner name,
business email, mobile, retail/wholesale/both, GST status and optional GSTIN), **Address**, **Branding** (logo
upload, display name, optional brand colour, live bill-header preview), **Preferences** (Tamil or English, INR,
Asia/Kolkata, optional UPI ID, single or multiple branches, main branch name) and **Review**. Each step is
validated in the browser and again on the server, then saved, so a refresh or a later visit resumes where the
user left off. Completing setup creates the workspace and redirects to `/w/[slug]`, which shows the shop's logo
(or initials) and display name with "Powered by SoleSync". `/workspace` sends a user to their own workspace.
Users who already have a workspace are never asked to register again.

**Models** (`src/models`):

- `Shop`: unique `shopCode` (e.g. `SS-7K3QX2`), unique `slug`, `ownerId`, `business`, `address`, `branding`
  (`displayName`, `accentColor`, `logo` on Cloudinary), `preferences`, `onboardingStatus`, timestamps.
- `Branch`: `shopId`, `name`, `code`, `isMain`, address. At most one main branch per shop (unique index).
- `ShopMembership`: `shopId`, `userId`, `role` (`owner` for now), `status`. Unique per shop and user.
- `OnboardingDraft`: one per user, holds in-progress answers. Expires after 30 days; removed on completion.

**Safe creation:** answers live in the draft until the user confirms, so no half-filled shop is ever created.
Creation (`src/lib/shop/workspace.ts`) runs as a MongoDB transaction where the database supports it (Atlas,
replica sets) and as idempotent upserts otherwise. One shop per owner (unique `ownerId`) means a double click,
a retry or concurrent requests all end on the same shop, and a retry finishes an interrupted creation.

**Isolation:** pages and actions read the user from the session, never a user or shop id from the browser.
A workspace loads only through an active membership of the signed-in user; any other slug returns 404.

**Logos:** PNG, JPG or WebP up to 2 MB. The server checks the file's real bytes (not its name or declared type),
so renamed files and SVG/HTML are rejected, before anything is sent to Cloudinary. Uploads are rate limited.

**Cloudinary setup:** create an account at cloudinary.com, copy the cloud name, API key and API secret from the
Console dashboard into `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET`, and restart
the server. `CLOUDINARY_FOLDER` (optional, default `solesync`) sets the upload folder. The secret stays on the
server; uploads go through a server action.

**Not in this phase:** the full dashboard, billing, products, inventory, staff permissions, more than one shop
per owner, and editing shop details after setup.

## Multi-tenant workspaces & roles (Phase 4)

Every shop is an isolated tenant at `/w/[slug]`. A user can belong to several shops: the shop name at the top left
switches between them, and `/workspace` lets users with several shops choose one. Inside a shop, the branch picker
(top right) sets the branch the member is working in.

**Roles** (`src/lib/rbac/permissions.ts` is the single source of truth):

| Permission | Owner | Branch manager | Cashier / Staff |
| --- | :-: | :-: | :-: |
| Open the workspace | ✓ | ✓ | ✓ |
| Branch access | All branches | Assigned only | Assigned only |
| View business details and settings | ✓ | | |
| Change business settings | ✓ | | |
| Create, edit, deactivate branches | ✓ | | |
| View team | ✓ | Own branches | |
| Invite, change roles, deactivate members | ✓ | | |
| Activity log | ✓ | | |
| Business-wide and financial reports | ✓ | | |
| Branch reports | ✓ | ✓ | |
| Manage stock | ✓ | ✓ | |
| View stock (limited) | ✓ | ✓ | ✓ |
| Billing and returns | ✓ | ✓ | ✓ |

Reports, stock and billing permissions are defined now and are enforced when those features arrive.

**Super admin** is a platform role on the account, separate from shop roles: it opens `/admin` (shop and account
directory, suspend or reactivate shops and accounts) and gives no access to any shop's workspace. It can only be
granted from the command line: `npm run platform:role -- someone@example.com super_admin` (or `user` to remove).

**Enforcement** (`src/lib/rbac/context.ts`): pages, server actions and API routes (`/api/w/[slug]/branches`,
`/api/w/[slug]/members`) resolve the shop from the URL slug and require the signed-in user's own active membership,
read from the database on every request. Shop and user ids from the browser are never trusted; every query is
pinned to the authorized shop, and branch-level data to the member's branches. Non-members get 404 (a shop's
existence is not revealed), members without the permission get the access-denied page or 403, and requests without
a session get 401 (API) or a login redirect. Because nothing role-related is stored in the session, role changes,
branch changes, deactivations and suspensions apply to the member's very next request.

**Employees:** owners invite by email with a role (manager or staff) and branches. Invitations are single-use,
expire after 7 days, are stored only as a SHA-256 hash, and can be resent (new link, old one stops working) or
revoked. Accepting requires signing in with the invited, verified email address and is an explicit POST. Owners
can change roles (including promoting another owner), reassign branches, and deactivate or reactivate members. A
shop always keeps at least one active owner, and nobody can deactivate themselves.

**Branches:** owners add and edit branches and deactivate or reactivate them. The main branch created during
onboarding cannot be deactivated. Staff assigned only to a deactivated branch lose access to it.

**Audit log:** invitations, role and branch changes, member status, branch changes and platform suspensions are
recorded in `AuditLog` and shown to owners on the Team page.

**Database changes (additive, existing data is kept):** `User.platformRole`, `User.status`; `Shop.status`;
`Branch.status`, `Branch.phone`; `ShopMembership.branchIds`, `ShopMembership.invitedBy`; new collections
`invitations` and `auditlogs`. Missing fields on older documents read as their defaults (active, user).

**Not in this phase:** per-member custom permissions, a manager inviting staff, editing business settings in the
app, multiple shops created by one owner, and the billing, stock and report features the permissions describe.
