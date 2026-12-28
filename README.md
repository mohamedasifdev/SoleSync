# SoleSync

**AI-Powered Smart Footwear Retail Intelligence Platform**. _Every Step. Perfectly Synced._

Phase 1: marketing landing page. Phase 2: authentication.

## Stack

Next.js 16 (App Router, Cache Components), TypeScript, Tailwind CSS v4, Lucide React, Framer Motion (UI motion), GSAP with ScrollTrigger (hero intro and the scroll-driven tagline).
Auth: Auth.js v5 (`next-auth@beta`), Google OAuth, MongoDB with Mongoose, bcrypt, Zod, Nodemailer (Gmail SMTP).

## Setup

```bash
npm install
cp .env.example .env.local   # then fill in the values
npm run dev
```

You need MongoDB (local or Atlas) and an `AUTH_SECRET` (`npx auth secret`). Google sign-in and email are
optional in development: without Google keys the Google button is disabled, and without `SMTP_USER`/`SMTP_PASS`
emails (verification, reset, invitations) are printed to the dev server console. Both are required in production.
Cloudinary is optional too: without its keys, logo upload is switched off and shops use an initials logo.

## Scripts

```bash
npm run dev     # http://localhost:3000
npm run build
npm start
npm run lint
npm test                                  # unit and integration tests, in throwaway databases
npm run test:browser                      # offline billing, assistant, voice, forecasts and picture search in a real Chrome; run npm run build first
npm run intelligence:run                  # calculate forecasts that are a day old (-- --shop=address for one shop)
npm run vision:model                      # fetch the picture model (94 MB; npm run build does it too)
npm run ai:check                          # ask the real AI service about an invented shop (needs a key, free)
npm run barcodes:backfill -- --dry-run    # shop barcodes for older products: show what would change
npm run email:check                       # test SMTP login (reads .env.local)
npm run email:check -- you@example.com    # ...and send one test email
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
public/images/            solesync-logo.svg + solesync-logo-light.svg (for dark surfaces);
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
`src/lib/email/*`, `src/models/*` (User, AuthToken, RateLimit), `src/components/auth/*` (forms and layout).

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

## Email (Nodemailer + Gmail SMTP)

`src/lib/email/` is the only place that sends email: `transport.ts` (SMTP connection, sending, error
classification, safe logs), `templates.ts` (one HTML + plain-text layout) and `index.ts` (one function per email).

| Email | When |
|---|---|
| Verify your email | sign up, resend verification |
| Reset your password | forgot password |
| Password changed | after a reset |
| You already have an account | someone signs up with a registered email |
| Google sign-in added | an account is linked to Google |
| Shop invitation | invite or resend from the Team page |

**Gmail setup.** Turn on 2-Step Verification for the Gmail account, create an App Password at
https://myaccount.google.com/apppasswords, and set `SMTP_USER` (the Gmail address) and `SMTP_PASS` (the App
Password, never the account password) in `.env.local`. Keep `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`,
`SMTP_SECURE=true`. `EMAIL_FROM` may stay empty (it then uses `SMTP_USER`); if set, it must be the same address
or a verified Gmail "Send mail as" alias. Check with `npm run email:check -- you@example.com`.

**Behaviour.**
- Without SMTP settings, development prints each email (with its link) to the server console; production
  sends nothing and logs "SMTP is not configured".
- Sign up, forgot password and resend verification send in the background and always show the same answer,
  so the response never reveals whether an account exists. Delivery failures go to the server log only.
- Invitations report the real outcome to the owner: "sent", or an error such as "the email service could not
  be reached". A failed invitation stays valid and can be resent at once.
- Duplicates are prevented by the existing rate limits and resend cooldowns, plus a 60-second guard against
  sending an identical message twice.
- Logs show the error kind, SMTP code and a masked recipient (`ab***@gmail.com`), never passwords. Links appear
  in the log only in development.

**Email deliverability.** Messages are sent over TLS from an authenticated Gmail account with the display name
"SoleSync", as multipart HTML + plain text, with no images, tracking or marketing content, one action link per
email, and `Auto-Submitted: auto-generated`. This helps, but no setup guarantees inbox placement: Gmail and
other providers decide that from reputation and recipient behaviour. A personal Gmail account is also limited
to roughly 500 recipients a day.

**Custom domain (future).** Before sending as e.g. `no-reply@your-domain.com` (Google Workspace, or a
transactional provider through `SMTP_*`), publish for that domain:
- **SPF** — a TXT record listing the sending service, e.g. `v=spf1 include:_spf.google.com ~all` for Google
  Workspace. Only one SPF record per domain.
- **DKIM** — generate the key in the provider's admin console (Google Admin > Apps > Gmail > Authenticate email)
  and publish the TXT record it gives (`google._domainkey`), then start authentication.
- **DMARC** — a TXT record at `_dmarc`, starting with monitoring:
  `v=DMARC1; p=none; rua=mailto:dmarc-reports@your-domain.com`, then `p=quarantine` or `p=reject` once reports
  show SPF/DKIM pass and align with the From domain.
Then set `EMAIL_FROM` to the new address and confirm the headers of a test email show `spf=pass`, `dkim=pass`
and `dmarc=pass` (Gmail: "Show original").

## Purchases & suppliers (Phase 7)

Suppliers, purchase orders, goods receipts, supplier invoices, payments, returns and a ledger per supplier. Pages: `/w/[slug]/suppliers` and `/w/[slug]/purchases`. Code: `src/lib/purchases` (services), `src/models/Purchasing.ts`, `src/models/Supplier.ts`, `src/app/actions/purchasing.ts`.

**What moves what**

| Step | Stock | Supplier balance |
| --- | --- | --- |
| Draft or confirm a purchase order | no change | no change |
| Receive goods (GRN) | accepted pairs added | no change |
| Record the invoice for those receipts | no change | goes up |
| Direct purchase | added | goes up, less anything paid now |
| Payment or advance | no change | goes down |
| Return to supplier | removed | goes down by the billed value |

Stock only changes through the inventory engine (`applyStock`). Goods are received at the branch named on the order.

**Consistency.** Each operation is written down first as a `PurchasePosting` (unique per form submission), then stock is applied, then documents and ledger entries. A short lease on the supplier serialises its operations.
- Atlas or any replica set: documents and ledger commit in one transaction.
- Standalone MongoDB: there are no transactions. An interrupted operation stays `pending`, and is completed exactly once by the next operation on that supplier or the next visit to a purchase page. Until then its stock may show before its bill. If the process died while holding the lease, that supplier is busy for up to 60 seconds.

**Money** is integer paise. Ledger entries and allocations are append-only: mistakes are corrected with reversals (cancel invoice, reverse payment, receipt or return) or a balance adjustment.

**Costing policy.** Purchases never change a product's purchase price. The actual cost of each line is kept on its receipt and invoice for later profit reports, and purchase forms suggest the last received cost.

**Permissions**

| | Owner | Branch manager | Staff | Super admin |
| --- | --- | --- | --- | --- |
| Supplier contact details | yes | yes | no | no |
| Add, edit, archive suppliers | yes | no | no | no |
| Draft purchase orders | yes | own branches, no costs | no | no |
| Confirm or cancel orders | yes | no | no | no |
| Receive goods | yes | own branches | no | no |
| Costs, invoices, payments, returns, ledger, exports | yes | no | no | no |

Costs and balances are removed on the server, so they never reach a manager's browser.

## Billing, sales, returns & customers (Phase 8)

Pages: `/w/[slug]/billing` (counter, held bills, billing settings), `/sales` (history, bill, daily summary, return, exchange), `/returns`, `/customers`. Code: `src/lib/sales` (services), `src/models/Sales.ts`, `src/models/Customer.ts`, `src/app/actions/sales.ts`, `src/components/sales`.

| Action | Stock | Money | Record |
| --- | --- | --- | --- |
| Hold a bill | no change | no change | `HeldBill` |
| Complete a sale | sold pairs removed | received | `Sale` (INV) |
| Return | resellable pairs added | refunded | `SalesReturn` (CRN) |
| Exchange | resellable pairs added, new pairs removed | only the difference | `SalesReturn` + a new `Sale` |
| Cancel a bill | resellable pairs added | refunded by the original methods | `SalesReturn` (cancellation) |

**Pricing** is integer paise. The browser shows a running total, but the server prices every bill again from its own records and refuses it if the total differs. A bill discount is shared over the lines, and each line keeps what the customer actually paid for it, so partial refunds add up exactly to the bill.

**GST** is charged only when the shop is saved as GST-registered with a GSTIN, at each product's own rate: CGST and SGST in equal halves within the state, IGST otherwise. Composition and unregistered shops charge none.

**Consistency.** Every operation has a unique `SalePosting`, so repeating a request returns the first result.
- Atlas or any replica set: bill number, stock, bill and money commit in one transaction.
- Standalone MongoDB: the operation is written down first and then carried out in repeatable steps. An interrupted one is finished once by a retry, the next change to that bill, or the next visit to a sales page. The number of a refused bill can be set aside until the next bill uses it.

Sales, returns and money entries cannot be edited or deleted; corrections are new records.

**Permissions**

| | Owner | Manager (own branches) | Cashier (own branches) |
| --- | --- | --- | --- |
| Bill, hold, customers | yes | yes | yes |
| Sales history | all | own branches | own bills only |
| Discounts | no limit | up to the set limit, 0% at first | up to the set limit, 0% at first |
| Change a price | yes | if allowed in settings | no |
| Approve held discounts | yes | within their own limit | no |
| Returns and exchanges | yes | yes | if allowed in settings |
| Cancel a bill, daily summary, customer totals | yes | yes | no |
| Cost and gross profit, billing settings | yes | no | no |

Payments are recorded by the cashier ("manual"); nothing is verified with a bank or gateway. For billing without internet see Phase 11.

## Invoices & receipts (Phase 8.1)

Every bill, return, exchange and cancellation can be printed (58 mm, 80 mm, A4), downloaded as a PDF, emailed, sent through WhatsApp or opened by the customer with a QR code. Settings: `/w/[slug]/billing/receipts` (owner). Code: `src/lib/receipts`, `src/components/receipts`, `src/models/Receipts.ts`, `src/app/actions/receipts.ts`, `src/app/r/[token]`.

**One document, three drawings.** `model.ts` turns a saved sale or return into a document: titles, rows and amounts exactly as they were saved. Nothing is recalculated from today's products or GST rates, and costs, profit and internal notes are never read into it. `html.ts` draws it for printing and previews, `pdf.ts` draws it with PDFKit, and `/r/[token]` shows it to the customer. Printing or sharing never writes to sales, stock or money; it only adds a line to `ReceiptDelivery`.

**Printing** uses the browser's print window.
- Install the printer in Windows, macOS or Android with its own driver, and choose the 58 mm or 80 mm roll as its paper size.
- In the print window choose that printer, 100% scale, no margins, no headers and footers. The browser remembers this.
- The page is as long as the bill, so a roll has no blank tail. Whether the paper is cut is a setting of the printer's driver.
- On phones and tablets the bill opens in its own tab, because they cannot print a part of a page.
- A browser cannot print silently, open a cash drawer or talk to a Bluetooth printer directly. A small native helper (ESC/POS over USB, Bluetooth or the network) could add this later; `ReceiptDoc` is the input it would need.

**Customer links**
- The address ends in 192 random-looking bits: an HMAC of the link's id and a random value, made with `AUTH_SECRET`. The database keeps only a SHA-256 hash of it, so a copy of the database opens no bills.
- Anyone who has the link can open that one bill until it expires (30 days to 1 year) or an owner or manager turns it off or replaces it. It shows nothing else of the shop.
- The pages are not indexed, not cached and send no referrer. Opening them is rate limited by address.
- `APP_URL` must be the public `https` address in production. Otherwise bills print without a QR code, and messages carry no link.
- The token is part of the address, so it appears in the hosting provider's request logs. Keep those private.

**WhatsApp** opens a chat with the message typed in; a person presses send. On phones that support it, the PDF itself can be shared. SoleSync cannot know whether a message was sent, and says so.

**Email** goes through the same Nodemailer account as other emails, with the A4 PDF attached. "Accepted" means that the mail server took it, not that it reached the inbox. A second press never sends twice; each address gets at most 5 bills an hour. Gmail also limits how many emails an account can send in a day.

**GST particulars.** Titles, HSN, taxable value, tax split, place of supply and GSTIN cannot be switched off. A bill that lacks a particular shows a notice to staff. The line for a signature is only on A4, so give business customers the A4 invoice. SoleSync does not register e-invoices (no IRN or signed QR code): the QR code opens the bill.

**Fonts.** `assets/fonts` (Plus Jakarta Sans, Noto Sans Tamil, SIL Open Font License) is embedded in PDFs. Text in other scripts, such as Hindi, is not covered.

| | Owner | Manager (own branches) | Cashier (own bills) |
| --- | --- | --- | --- |
| Print, PDF, WhatsApp, email, QR | yes | yes | yes |
| Turn off or replace a customer link | yes | yes | no |
| See what was printed and shared | yes | yes | no |
| Invoice settings | yes | no | no |

Platform administrators have no access to a shop's bills.

## Barcodes, labels and scanning (Phase 9)

Every size and colour has its own shop barcode (Code 128, `100001` and up, unique per shop) and a product QR. Pages: `/w/[slug]/barcodes`, `/w/[slug]/inventory/scan`, `/w/[slug]/inventory/counts`. Code: `src/lib/barcodes`, `src/lib/labels`, `src/lib/scanning`, `src/lib/counts`, `src/components/scanner`, `src/components/barcodes`, `src/components/counts`.

**One registry.** `Barcode` holds one row per code, internal or manufacturer's, with a unique index on (shop, canonical key), so one scan can never mean two items. UPC-A, UPC-E and EAN-13 spellings of one number share a key. A shop barcode never changes; when its item is deleted the number is retired, not reused. A manufacturer's barcode printed on every size is linked to the whole product, and scanning it asks for the size.

**Older products** get their barcodes from the button on the Barcodes & labels page, or from `npm run barcodes:backfill` (`-- --dry-run` first, `-- --shop=<address>` for one shop). It only adds, and can be repeated or stopped at any time. Numbers used on two items are marked as conflicts for a person to decide.

**One lookup.** The camera, USB and Bluetooth scanners in keyboard mode, and typed codes all go through `POST /api/w/[slug]/scan`, which needs a login and the permission of the page it is used on, and never returns costs. The contract is in [docs/scan-events.md](docs/scan-events.md); SoleScan devices are meant to use it later, and no device endpoint exists yet. Camera pictures are read in the browser and never leave it. The camera needs HTTPS or localhost.

**Labels** are laid out once in millimetres (`layout.ts`) and drawn for the preview, printing and PDF. Bars are whole printer dots at 203 or 300 dpi. In the print window choose the label's paper size, no margins and 100% scale. Printing never changes stock. The labels do not replace the declarations packaging rules require from the maker.

**Stock counts** compare what was scanned with the stock at that moment. Stock changes only when a count is approved, once; an item sold or received in between must be counted again.

**Permissions.** Owners do everything. Managers and staff start with what their role allows; the owner can give one person more on the Team page (`barcodes.manage`, `labels.print`, `labels.templates`, `counts.manage`, `counts.approve`).

**Tests** (`npm test`) use MongoDB on this computer, or `TEST_MONGODB_URI`, and always a new database named `solesync_test_*` that is dropped afterwards.

## Reports, expenses and branch analytics (Phase 10)

Pages: `/w/[slug]/reports` and `/w/[slug]/expenses`. Code: `src/lib/reports`, `src/lib/expenses`, `src/components/reports`, `src/components/expenses`. Samples made from test data are in [docs/report-samples](docs/report-samples).

**One calculation.** `src/lib/sales/tally.ts` adds up bills and returns for the dashboard, the daily summary and every report. The screen, CSV, Excel, PDF, print and saved reports all go through `buildReport`, so they share permissions, branches and figures. Everything is worked out live; nothing is precomputed.

**What the words mean**

| | |
|---|---|
| Net sales | Billed after discounts, less returns, exchanges and cancelled bills. A cancelled bill counts on its day and is taken off on the day it was cancelled. |
| Revenue | Net sales without GST and rounding |
| Cost of goods | The cost kept on each bill line when it was billed: the last goods received for that size, or else the product's purchase price. It is not FIFO or an average, and later price changes never alter a past profit. Returned goods come off only when they went back into stock. |
| Gross profit | Revenue less cost of goods, only for lines with a known cost. The rest is shown as a number of pairs and an amount. |
| Operating profit | Gross profit less approved running costs. A management estimate, not a statutory account. |

Supplier payments and lasting purchases (furniture, equipment) are never running costs. Supplier payments have no branch, so they appear only when all branches are chosen.

**Expenses** recorded by an owner count at once; those of a manager wait for approval. An expense is never deleted, only cancelled with a reason, and every change is in its history. Receipts are private Cloudinary files that only this server reads, for people who may see the expense.

**Permissions.** Owners see everything. Managers see their own branches, without costs, profit, GST or supplier money; the owner can add expenses for one person on the Team page (`expenses.view`, `expenses.manage`), which still leaves out salaries. Cashiers see only their own sales.

**Limits.** A report covers up to three years. Excel and CSV hold up to 20,000 rows, PDF and print 3,000; a file that is cut says so.

**GST** figures are for checking with an accountant. SoleSync files nothing and does not produce GSTR files.

## Offline billing (Phase 11)

Pages: `/w/[slug]/offline` (this device, bills to review, counters and settings) and `/offline` (the counter without internet). Code: `src/lib/offline` (server), `src/lib/offline/client` (browser), `src/components/offline`. How it works, its security and its limits: [docs/offline.md](docs/offline.md).

**To start.** The owner turns it on under Offline billing, Counters and settings, and gives cashiers the permission on the Team page. Then each person opens Offline billing on their billing computer, chooses "Prepare this device" and sets a PIN. It is off for every shop until then. No new environment variables are needed; authorizations are signed with keys derived from `AUTH_SECRET`, so changing that secret means preparing the counters again.

**Stock.** Each counter gets pairs set aside for it while online and can sell only those offline, so two counters can never sell the same pair.

**Numbers.** An offline bill has a provisional reference and is not a tax invoice. The official number is given when it is synchronized.

## AI assistant (Phase 12.1)

Pages: `/w/[slug]/assistant`, a panel on every workspace page, and `/w/[slug]/assistant/settings` for the owner. Code: `src/lib/ai` (server), `src/components/assistant`. How it works, what it sends out and its limits: [docs/assistant.md](docs/assistant.md).

**To start.** Set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_AI_TOKEN` on the server (free, no payment method; steps in `.env.example`), run `npm run ai:check`, then the owner turns the assistant on in its settings. It is off for every shop until then, because questions and the figures they need go to an outside company. Without a key, "Check what needs attention" and everything else still work.

**Read only.** It looks things up through 30 fixed lookups that use the report and stock services with the person's own permissions. It cannot change any record.

**Tests.** The automated tests use a simulated AI service. They show that SoleSync is safe and correct around a model, not how well a real model understands people; `npm run ai:check` is for that.

## Voice (Phase 12.2)

The same assistant, spoken to in Tamil, Thunglish or English: **Voice** on the assistant page and in the panel, and **Ask by voice** on the dashboard. The browser listens and speaks, so there is no cost, no key and no new environment variable. The owner turns it on in the assistant settings; it is off until then, because Chrome sends the sound to Google and Edge to Microsoft. It needs HTTPS. On a PC, Edge is the better choice, because Chrome there usually has no Tamil voice. Details, browsers, limits and a list to try on real devices: [docs/voice-assistant.md](docs/voice-assistant.md).

## Retail intelligence and picture search (Phase 12.3)

Demand for 7, 15 and 30 days with a likely range, from the shop down to a size at a branch; what to order and why; slow stock, returns, and
pairs to move between branches; alerts. Calculated in the app from the shop's own records, tested on its own past, without an outside
service. Suggestions open the normal order and transfer forms, and a person saves them. Method, test results and limits: [docs/intelligence.md](docs/intelligence.md).

Picture search finds products that look like a photo. The model runs in the browser and the photo stays there. The owner turns it on.
Model, licence, test results: [docs/visual-search.md](docs/visual-search.md).
