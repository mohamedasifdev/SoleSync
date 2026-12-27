# Offline billing

How a counter keeps billing without internet, and how those bills become official. The stock
strategy below was written before the code and is what the code implements.

Words used here:

- **Counter**: one browser, prepared by one person for one branch. The database calls it an `OfflineDevice`.
- **Set-aside pairs**: pairs of a size that only one counter may sell without internet.
- **Provisional bill**: a sale saved on the counter that the server has not confirmed yet.

## What works without internet

| Works offline | Needs internet |
| --- | --- |
| Opening a prepared workspace after unlocking it | Login, Google sign-in, passwords, registration, invitations |
| Product search, filters, prices, small pictures | Editing products, prices, barcodes |
| Camera, USB, Bluetooth and typed scanning | Suppliers, purchases, receiving goods, supplier payments |
| Making a bill, discounts within your limit, GST, change | Returns, exchanges, refunds, cancelling a bill |
| Bills held on this device | Held bills on the server, asking for discount approval |
| Cash; other methods only if the owner allowed them | Stock changes, transfers, approving counts, expenses |
| Provisional receipt: view and print | Official invoice, PDF, email, WhatsApp, customer QR link |
| Your recent bills and the last dashboard figures, marked with their time | Live reports, team, branches, settings |

Anything not listed on the left is not queued. It says that it needs internet.

## Stock: who may sell the last pair

The server is the only authority on stock. Two counters without internet cannot ask it, so the
question "is this pair still there?" must be answered **before** the connection drops.

1. While online, each counter gets pairs **set aside** for it. They are stored in the stock row
   itself: `Inventory.offlineHolds = [{ d: counter, n: pairs }]`.
2. `quantity` stays the number of pairs physically in the branch. The pairs anyone else may take
   are `quantity - sum(offlineHolds)`.
3. The stock engine (`src/lib/inventory/engine.ts`) enforces this for every decrease: online bills,
   transfers, corrections, supplier returns. The check and the change are one atomic write to one row.
4. Offline, a counter sells only what is set aside for it, less what it has already sold.
5. When the bill reaches the server, `quantity` and the counter's set-aside pairs go down together.

So two offline counters can never sell the same pair, and stock can never go below zero.
Invariant at all times: `0 <= sum(offlineHolds) <= quantity`.

**How many.** The owner chooses a share of each size (50% by default, rounded up, so a single pair
can be set aside). It is divided evenly between the branch's counters; an odd pair goes to a
counter chosen per size, so one counter does not win every single pair.

**Selling online from a prepared counter** uses free pairs first, then the counter's own set-aside
pairs, so a prepared counter never refuses its own last pair.

**Changing the amount.** Raising is done by the server and needs no agreement: the worst case is that
the counter does not know yet and sells less. Lowering is done by the counter first, locally, and
only then on the server, so a lost answer can never leave the counter believing it has more than it
does. A release carries the sequence number of the last refresh, so one that arrives late is ignored.

**When a counter disappears.** Set-aside pairs return to general stock three days after the
counter's authorization ends, or when the owner releases them. If that counter later comes back with
bills, they are checked against live stock. If the pairs are gone, the bill goes to review. It is
not lost, and stock does not go negative.

**What this cannot do.** It cannot stop a physical mistake, such as a pair handed over without a bill
or taken from another counter's pile. It also means a size can show "0 left" at one counter while
another still has its pair set aside.

## Bill numbers and GST

- Offline bills get a **provisional reference** such as `OFF-BR01-D03-000125`: branch, counter, running
  number. It is never reused and stays on the bill for good.
- The official number (`INV/2627/00042`) is given by the server when the bill is synchronized, from the
  shop's one series, in the financial year of the sale. No counter can create or guess one.
- The provisional receipt says "Provisional bill", "Not a tax invoice", carries no signatory line and
  has no customer QR code.
- The official invoice shows its own issue date, the time of the sale and the provisional reference.

**GST position, to be confirmed with the shop's accountant.** Section 31(1) of the CGST Act asks a
registered person to issue the tax invoice before or at the time of handing over goods. A
provisional receipt is not that invoice, so the shop should give or send the official one once
synchronized. Rule 46(b) allows several invoice series, so a separate official series per counter
is possible and would let an offline counter issue the real invoice on the spot. That is a
business decision with its own controls, so it was not made here.

## Prices

The server signs every product row it sends to a counter, and the counter's tax and discount rules.
An offline bill carries those signed rows back. The server then:

- recalculates the bill from the signed rows, with the same `priceSale` used online;
- accepts an older price when the product changed **after** the counter's last update;
- sends the bill to review when anything does not match. It never changes what the customer paid.

## Security, and its limits

- Preparing needs a signed-in member with the "Bill without internet" permission. Cashiers have it
  only if the owner gives it. New counters of managers and cashiers wait for the owner's approval.
- The authorization is signed by the server (ECDSA P-256), lasts 8 to 72 hours, and names the user,
  shop, branch and counter. The counter checks it before opening; the server checks it again.
- Reopening offline asks for a PIN of 6 to 8 digits chosen on that device, and the counter locks itself after 10 idle
  minutes. Five wrong tries mean a wait that doubles each time. Only a salted, slow hash (PBKDF2) of it is
  stored. It is not the account password and works nowhere else.
- Each user, shop and branch has its own database in the browser.
- Logging out sends what it can, then removes the counter. If bills cannot be sent, the person is asked;
  the bills stay, the shop's products and customers are removed, and the device stays locked until the
  same person logs in again. Another person on the same browser cannot see or send them, except the
  owner, who can hand them in for review.
- Not stored: passwords, session cookies, card numbers, UPI PINs, purchase costs, other people's bills.

Limits that no web app can remove:

- **Revoking is not instant.** A counter without internet keeps working until its authorization ends.
  When it reconnects, its bills go to review instead of being posted.
- **A browser cannot protect data from someone who controls the computer.** They could read cached
  prices, stock and the names and mobile numbers of recent customers, try PINs against the stored
  hash, or change the clock. Use a computer account with a password and disk encryption.
- What such a person cannot do is get a changed bill posted: prices, limits and authorization are
  signed by the server and checked there.
- Counter ids are labels, not secrets.
- The browser may delete site data if the disk is nearly full or someone clears it. SoleSync asks for
  persistent storage and warns when it was refused. Unsynchronized bills exist only on that counter.

## Synchronizing

Runs when the connection returns, when the app opens or comes to the front, on a timer, after each
bill, and on demand. Chrome and Edge may also wake the page through Background Sync. **Nothing can be
promised while the app is closed**, and Safari and Firefox never sync in the background.

1. One tab holds a lock and does the work.
2. Bills are sent oldest first, ten at a time, with their operation id.
3. The server records the bill as received, checks it, then posts sale, stock, payment and invoice
   number as one operation, using the operation id as the key.
4. Sending the same bill again returns the first result. This also covers a sale tried online whose
   answer was lost and which was then saved offline: both use the same key.
5. Failures wait longer each time (5 seconds up to 15 minutes). Bills are never deleted for failing.

**App updates.** A new version is not offered while bills are waiting. The new service worker stores
the offline screen and everything it can load before it replaces the old one.

## Parts

```
Billing counter (Counter.tsx) -> useBilling -> online:  server actions, as before
                                            -> offline: IndexedDB: catalogue, set-aside pairs, sales
                                                          |
service worker: app files only      sync.ts (one tab, under a lock)
                                                          |
                         POST /api/w/<shop>/offline/<action>  (session, membership, permission, counter)
                                                          |
                     lib/offline/sync.ts -> lib/sales/posting.ts -> stock, sale, payment, number
                                         -> review, when something does not match
```

One database per shop, user and branch, `solesync-offline:<shop>:<user>:<branch>`: `products`, `variants`,
`codes` (barcodes and SKUs), `brands`, `categories`, `stock`, `customers` (recent, name and mobile),
`drafts` (the unfinished bill), `held`, `sales`, `online` (sales asked of the server and not answered),
`serverSales` (copies of recent bills), `events` (what happened here) and `meta` (rules, PIN hash,
counter, progress, checkpoints). A bill, its place in the queue, its conflict and its provisional
receipt are one row in `sales`, so they can never disagree.

## Where records live

| On the counter (IndexedDB) | On the server (MongoDB) | Joined by |
| --- | --- | --- |
| `sales.operationId` | `OfflineOperation.operationId`, `SalePosting.key = sale:<id>` | operation id |
| `sales.reference` | `OfflineOperation.reference`, `Sale.offline.reference` | provisional reference |
| `sales.saleNumber` after synchronizing | `Sale.number` | official number |
| `stock.held` | `Inventory.offlineHolds[].n` | counter and variant |
| `meta.rules` (signed authorization and rules) | `OfflineDevice` | counter id |

Sales are dated on the day they were made, so the day's cash adds up even when a bill arrives later.
A past day's report can therefore change when a late bill arrives.

## Bills that need review

| Reason | Who may decide | Can it be accepted? |
| --- | --- | --- |
| Not enough stock | Owner, manager | After the stock is corrected: "Try again" |
| Product archived or inactive | Owner, manager | Yes |
| Price differs from what the counter had been sent | Owner | Yes, at the price paid |
| Discount, price change or payment method not allowed | Owner | Yes, at the price paid |
| Authorization ended, data too old, or the clock was wrong | Owner | Yes |
| Counter or person no longer allowed, branch closed, offline billing off | Owner | Yes, except at a closed branch |
| Same reference or same bill sent with different contents | Owner | No: record it by hand if it was real |
| Signature or total does not add up | Owner | No: record it by hand if it was real |

Accepting posts the bill exactly as the customer paid it. Closing a bill without posting needs a
written reason and keeps the record. Every decision is in the activity log.

## Tested

- `npm test`: the server alone, and the browser's code with a simulated IndexedDB and network.
- `npm run test:browser` (after `npm run build`, needs Chrome): the built app in a real Chrome, with the
  connection cut and the browser closed and opened again.

Not tested on real devices yet: phones and tablets, Safari, Firefox, installed apps, thermal printers,
USB and Bluetooth scanners.
