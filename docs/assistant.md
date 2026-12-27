# AI assistant

How a question becomes an answer, what leaves SoleSync, and what keeps figures honest.

## The path of a question

```
Browser: chat page or side panel (src/components/assistant)
   │  POST /api/w/[slug]/assistant/chat      answer comes back as one JSON event per line
   ▼
Route: signed-in user, their shop and role from the session; JSON only, which another site cannot send
   ▼
service.ts: is it on? may this role use it? limits, saved conversation, mobiles and emails taken out
   ▼
engine.ts: at most 6 requests, 10 lookups and 110 seconds      ◄── knows nothing of HTTP or screens
   │                                   │
   ▼                                   ▼
provider/ (AI service)            tools/ (30 lookups)
 rules, question, results          access read again, permission checked, input validated
 returns words or a lookup         existing report and stock services, one shop only
                                        │
                     short result ──────┼────── card for the screen
                     to the model       ▼       straight from the server
                                  MongoDB, read only
   ▼
grounding.ts: figures in the text that no lookup returned are marked on the screen
```

The model never touches the database, never supplies a shop or user id, and never produces a card.
It can only name a lookup from the list, with arguments that pass that lookup's schema.

## What leaves SoleSync

| Sent to the AI service | Never sent |
| --- | --- |
| The question and the last few turns | Passwords, tokens, keys, environment variables, database ids |
| Results of the lookups made for it: totals, product names, prices, stock, supplier names | Customers' names (shown as #1, #2), mobile numbers, email addresses |
| Role, branch names, today's date | Anything the person's own role may not open |

Mobile numbers and email addresses typed into a question are masked before it is saved or sent. A
**name** typed into a question is not recognised and does go along.

## Figures

- Totals come from the same services as the report pages, in whole paise. The model is told to copy them.
- Missing costs, waiting offline bills and "this is an estimate" reach both the model and the card.
- After the answer, rupee amounts, percentages and counts of pairs in the text are compared with the
  lookups. One that matches nothing is named in a warning under the answer. The cards are the authority.

## Permissions

| | Owner | Manager | Cashier | Super admin |
| --- | --- | --- | --- | --- |
| Ask (once the owner has turned it on) | yes | if chosen | if chosen | not in shops |
| Sales, products, returns, stock | all branches | own branches | stock and prices at own branches, own sales | no |
| Costs, profit, GST, supplier balances | yes | no | no | no |
| Expenses | yes | only if given on the Team page | no | no |
| Settings and usage | yes | no | no | totals of all shops, no content |

Conversations belong to one person; the owner cannot read a cashier's. Whoever has lost a permission or
branch since can no longer open answers that used it. Access is read again before every lookup, so
removing someone also stops an answer that is being written.

## Limits

Per shop, set by the owner: questions per person and day (50) and per shop and month (1,000), and how long
conversations are kept (90 days; MongoDB deletes them). For all shops, in the environment:
`AI_DAILY_LIMIT` and `AI_MONTHLY_BUDGET_USD`. Costs are estimates from published prices, checked before a
question starts, so also set a spend limit in the AI company's own console.

## Changing the AI service

`provider/types.ts` is all the rest of the code knows. `anthropic.ts` uses the official SDK;
`compatible.ts` speaks the "chat completions" protocol of several other companies. The choice is made
only by environment variables. When the service fails the person is told; nothing moves to another
company or a dearer model by itself.

`npm run ai:check` asks the configured service twelve questions in English, Thunglish and Tamil about an
invented shop and compares the answers with figures worked out by hand. Run it before going live and
after changing the model.

## Not included

Voice, forecasts, picture search, and any change to records. The assistant explains how to do something
and offers the page.
