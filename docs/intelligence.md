# Retail intelligence (Phase 12.3)

Demand forecasts and what follows from them: what to order, what to move between branches, what does not sell,
what comes back too often. Picture search is described in [visual-search.md](visual-search.md).

Nothing here changes a bill, a price, an order or the stock. It reads the shop's records, writes its own results,
and opens the existing order and transfer forms filled in. A person saves them.

## How it is built

```
bills, returns, stock history, purchases          (MongoDB, only read)
   -> src/lib/intelligence/data.ts                cleaning
   -> engine.ts, models.ts                        methods, replays of the past, choice, ranges    (pure)
   -> run.ts -> IntelRun, IntelForecast           one calculation, kept until the next
   -> plan.ts, decisions.ts, returns.ts           with today's stock: order, move, slow stock     (on each page)
   -> alerts.ts -> IntelAlert                     points to look at
   -> /w/[slug]/intelligence, the assistant       the same results, by role
```

It is TypeScript inside the app. There is no Python service, no queue and no vector database.

| Looked at | Decision |
| --- | --- |
| Python with scikit-learn, statsmodels, pandas (FastAPI) | Good libraries, but a second server to run, secure and pay attention to, and free hosts put it to sleep. The methods a shop's history can support fit in one file. |
| Boosted trees, neural networks | Need far more history than one shop has. Models across shops would need their owners' permission. |
| The language model (Cloudflare) | Never used for a figure. It only reads finished results. |
| MongoDB aggregation alone | Used to read and group the records; replaying the past needs code. |

## What counts as demand

- Pairs on recorded bills, on the day of the bill. An offline bill counts from the day it was made, once it is recorded.
  Bills still waiting are told on the page and are not counted. What the forecast knew is fixed by a cutoff time.
- A cancelled bill is taken out, and so is the pair handed back in an exchange: the pair taken instead has its own bill.
- A pair returned for money stays in: it was asked for. The share that comes back fit for sale lowers what to buy.
- A size without stock is marked for those days, from the stock history. Those days count as unknown, not as zero.
- Today is left out. History goes back 760 days. Archived products are not forecast.
- No names of customers or staff are read.

## The forecast

Levels: shop, branch, category, product, and size with colour at a branch. 7, 15 and 30 days.

| Method | Kind |
| --- | --- |
| Average of 7, 28 or 91 days | statistical; 28 days is the baseline |
| Exponential smoothing, with and without trend | statistical |
| Same weeks last year | statistical, needs over a year |
| Croston, TSB | statistical, for sizes that sell now and then |
| Ridge regression on the shop's own history | trained; starts from the averages and moves away only as far as the data supports |

1. **Replay.** The engine goes back week by week, hides everything later (corrections made later too) and lets each
   method forecast. Older weeks choose the method, for each group. The newest weeks only check it.
2. **Choice.** Another method replaces the 28-day average only if it was better by at least 2 points.
3. **Range.** Low and high come from how far the forecasts missed in the replays, for 80 in 100 cases, and are never
   narrower than pure chance.
4. **Sizes.** A product's pairs are shared out by its own sales, mixed with the usual size curve of its category, gender and size
   system. UK, EU, US and kids' sizes are never mixed.
5. **Special days.** SoleSync knows no festival dates. The owner enters last year's and this year's under one name; the
   difference seen last time is used. A rise without earlier dates is not guessed.

**Kinds of answer**

| Shown as | When |
| --- | --- |
| Not enough data | Nothing to go by. No number is shown, and the page says what is missing. |
| Basic estimate | Under 56 days or 8 pairs. Its own sales, mixed with the typical product of its category; the category counts as 2 pairs. |
| Forecast, too new to be tested | Enough history, too few past weeks to test on. |
| Forecast, tested on past sales | Enough history, and its group was tested on weeks not used for choosing. |

## What to order

`order = expected sales until the goods have come and been sold + reserve - in stock - already on order`

18 expected, 5 in reserve, 12 in stock, 3 on order: 8 pairs.

- Expected sales cover the delivery time (middle of past deliveries, else the setting, 7 days) and the days an order should last (14).
- The reserve comes from how far sales ran above the forecast, and is never below the product's low stock limit.
- An order is suggested only when stock and incoming pairs together have fallen to the reorder point.
- Pairs set aside for offline counters count as stock there. Pairs on offline bills not recorded yet are taken off.
- "Prepare purchase order" opens the normal form with the sizes filled in. Nothing is saved until a person saves it.

**Between branches:** a branch gives only what it would not sell in 30 days plus its reserve, never pairs set aside for offline
counters. The same pair is never offered twice. "Prepare transfer" opens the normal transfer form.

## Slow and dead stock: rules, not a model

Points for days without a sale (60: 30, 120: 50), stock that lasts far too long, falling sales; a little more for age, discounts, returns and broken size
runs. Selling at this time last year takes 25 off. From 50 points a product is "dead", from 30 "slow", from 15 "watch". Every reason
is shown with its points. New products (under 30 days) are left out. The limits are in `stockRisk` in `decisions.ts`.

**Returns** are counted, not predicted. A product is marked when it comes back clearly more often than the shop's others, on a
cautious count. Reasons are those entered at the counter. Customers are neither read nor judged.

## Alerts

Raised after each calculation: running out, reorder, too much, dead, pace up or down, returns, missing sizes, uneven branches. One per
product, branch and kind. It can be marked as seen, done or dismissed; what is no longer true closes itself. Nothing is sent to anyone.

## Who sees what

| | Forecasts, orders, alerts | Cost | Calculate, settings | Picture search |
| --- | --- | --- | --- | --- |
| Owner | all branches | yes | yes | yes, and turns it on |
| Manager | own branches | with the cost permission | calculate | yes |
| Staff | only if given `intelligence.view` | no | no | yes |
| Super admin | counts and times of calculations only, no shop | no | no | no |

Checked on the server for every page, action, API and assistant tool. The shop comes from the session's membership, never from the request.

## When it is calculated

- At the first visit of a day, in the background of the page. "Calculate again" does it at once.
- Every night, if `CRON_SECRET` is set: `GET /api/cron/forecasts` with `Authorization: Bearer <secret>`. `vercel.json` asks for 3:00 in India.
  Only shops that have opened the page before are calculated. What does not fit in the time waits for the next round.
- From the command line: `npm run intelligence:run`, or `npm run intelligence:run -- --shop=my-shop`.

One calculation per shop at a time. If one fails, the last good result stays. "Training" is part of each calculation and takes a moment, so no
model file is stored. Results of older calculations are deleted, their scores are kept 400 days, and closed alerts 180 days.

## How good is it

**Real records, but not of a shoe shop.** [Online Retail II](https://archive.ics.uci.edu/dataset/502/online+retail+ii) (UCI, CC BY 4.0): two years of a British
gift wholesaler, 500 items drawn at random. 16 past weeks to choose, 10 to check. "Off by" is the sum of the misses over the pairs sold (WAPE), for 7, 15 and 30 days.

| | Chosen method | 28-day average | Inside the range (80% aimed at) |
| --- | --- | --- | --- |
| Whole shop | 9%, 7%, 11% | 18%, 22%, 25% | 90%, 90%, 80% |
| Steady items | 35%, 32%, 31% (the average itself) | the same | 84%, 76%, 74% |
| Items that rarely sell | 89%, 70%, 64% | | 97%, 93%, 91% |

The trained regression did not beat the plain average on the steady items there (38% against 36%), so the engine did not use it. For new items the
category rule was off by 58% after 7 days and 44% after 14.

**Made-up demand** (tests/support/demand.mjs) proves that the code finds a trend or a season that is really there. It says nothing about a shop.

**Your own shop:** the page "Data and accuracy" shows the same figures from its own past. Only those count. About 7 months of sales are needed.

Speed on one computer: 300 products over a year 1 s; 1,500 products with 15,000 sizes at branches over two years 7 s and about 570 MB.
Pages read finished results and never calculate them.

## Settings

| Variable | |
| --- | --- |
| `CRON_SECRET` | Optional, 16 characters or more. Without it the address answers 401 and forecasts are made at the first visit. |

Everything else is set by the owner under "Data and accuracy": delivery time, days an order should last, special days.

## When something is wrong

| | |
| --- | --- |
| "No forecast yet" | Press "Calculate now". There must be at least one bill before today. |
| Always "Basic estimate" | Under 8 weeks of sales, or under 8 pairs a year. The product page says which. |
| Suggestions seem too high | Check that arrivals and counts were recorded; look at "Why" at the product. |
| An offline bill is missing | It is waiting. It counts at the next calculation after it was recorded. |
| The night round does nothing | Is `CRON_SECRET` set? Did the shop open the page once? The admin page shows the last calculations. |

## Tests

```bash
npm test                              # arithmetic, records, roles, assistant; in throwaway databases
INVENTORY_TRANSACTIONS=off npm test   # the same without database transactions
npm run build && npm run test:browser # in a real Chrome
```

## To check by hand

- [ ] The forecast of a product you know well. Is its range believable?
- [ ] A suggested order against what you would order yourself.
- [ ] "Data and accuracy" after some months: off by less than the simple average?
- [ ] A manager sees only their branches, and staff nothing of this.
- [ ] The dates of your festivals of last year and this year.

## Left for Phase 14

From Phase 12.2, still open:

- Voice with a real microphone, on phones and tablets, in Safari and Firefox, and in the installed app
- Voice with the noise of a real shop, and which Tamil voices devices have
- Cloudflare refused requests at about 3,100 units by our count, though 10,000 are free a day: find out how it counts
- The full set of live assistant questions, again
- Sharing common expenses between branches, and branch profits that add up to the shop's. Until then no recommendation here uses branch profit.
