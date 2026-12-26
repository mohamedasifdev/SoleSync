# Scan events

One contract for every code SoleSync reads, whatever read it. The types live in
[`src/lib/scanning/contract.ts`](../src/lib/scanning/contract.ts); this page explains them and
sets out how SoleScan devices will join in a later phase.

## What works today

| Source | Read by | `source` |
| --- | --- | --- |
| Phone, tablet or webcam | The browser, on the device. No picture leaves it. | `camera` |
| USB or Bluetooth scanner in keyboard mode | Key presses faster than typing | `keyboard` |
| Typed by a person | A text box | `manual` |
| SoleScan | Not available. The server refuses it. | `solescan` |

Every scan is sent to `POST /api/w/{shop}/scan` with the member's own session:

```json
{
  "v": 1,
  "eventId": "0b7e0a0e-5a53-4a0a-9c55-0d8f7f3e2a11",
  "source": "keyboard",
  "value": "100042",
  "format": "code128",
  "at": "2026-01-15T09:30:00.000Z",
  "deviceId": null,
  "branchId": "<branch id>",
  "workflow": "billing"
}
```

- `eventId` is new for each physical scan and stays the same when that scan is sent again.
- `value` is text exactly as read, so leading zeros survive.
- `at` is the device's clock. It is for ordering on screen only.
- There is no shop and no user in the event. Both come from the signed-in connection.
- `workflow` decides the permission that is checked: billing needs billing, counting needs stock counts.

The answer has a `status`: `ok`, `ambiguous` (a person picks from `choices`), `unknown`, `invalid`,
`inactive`, `archived` or `retired`. It never contains costs. Looking a code up changes nothing;
each page decides what the item means and saves through the same services as before.

## How SoleScan will connect (design only, nothing is built)

1. **Pairing.** The owner or a manager opens Pair scanner at a branch. SoleSync shows a one-time
   code for five minutes. The device sends it once and gets its own random secret, stored hashed on
   the server. The device record holds the shop, the branch and a revoked flag.
2. **Authentication.** The device signs in with its secret. Shop, branch and device id come from the
   record found by that secret. Ids inside an event are ignored, so a scanner cannot speak for
   another shop or device.
3. **Routing.** A cashier attaches a paired scanner to the page they have open. Events go to that
   page's session only, under the permissions of that signed-in member. A scanner attached to nobody
   is told so and its scans are dropped.
4. **Exactly once.** The device repeats an event with the same `eventId` until it is acknowledged.
   The gateway remembers ids per device for ten minutes and passes each on once.
5. **Acknowledgement.** `received`, then `ok`, `unknown` or `refused`, so the device can show a light
   or a sound.
6. **Connection status.** A heartbeat every 30 seconds; after 90 seconds the counter shows the
   scanner as disconnected.
7. **Transport.** WebSocket or MQTT over TLS, with one topic per device. The gateway checks the
   device, fills in the trusted fields and calls the same `resolveScan`. Nothing in the contract
   depends on the transport.

Until pairing exists, no public endpoint accepts device events.
