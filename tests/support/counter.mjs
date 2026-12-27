/** An offline counter as the server sees it, without a browser: for testing the server alone. */
import { randomUUID } from "node:crypto";

export async function serverCounter(s, who, { branch = s.main, name = "Counter", installationId = randomUUID() } = {}) {
  const devices = await import("@/lib/offline/devices");
  const holds = await import("@/lib/offline/holds");
  const data = await import("@/lib/offline/dataset");
  const shared = await import("@/lib/offline/shared");
  const { priceSale, NO_DISCOUNT } = await import("@/lib/sales/pricing");
  const { supplyTypeOf } = await import("@/lib/sales/constants");
  const ctx = await s.as(who);
  const userName = `Test ${who[0].toUpperCase()}${who.slice(1)}`;
  const r = await devices.registerDevice(ctx, { installationId, branchId: String(branch._id), name }, userName);
  if (!r.ok) throw Object.assign(new Error(r.message), { code: r.code });
  const id = String(r.device._id);
  const c = {
    id, installationId, ctx, userName, sequence: 0, seq: 0, since: 0, unsynced: {}, stock: new Map(), products: new Map(), workspace: null, last: null,
    async own() {
      const o = await devices.ownDevice(await s.as(who), id);
      if (!o.ok) throw Object.assign(new Error(o.message), { code: o.code });
      return o;
    },
    async load() {
      const now = await s.as(who);
      const o = await c.own();
      c.workspace = await data.workspaceData(now, o.device, o.settings, o.branch, userName);
      for (let after = "", more = true; more; ) {
        const page = await data.cataloguePage(now, o.branch.id, { since: 0, after });
        for (const p of page.products) for (const v of p.variants) c.products.set(v.id, { p, v });
        more = Boolean(page.next);
        after = page.next ?? "";
      }
      return c;
    },
    async refresh(full = false) {
      const o = await c.own();
      const a = await holds.refreshStock(o.device, { percent: o.settings.allocationPercent, since: c.since, seq: c.seq, unsynced: c.unsynced, full });
      if (a.full) c.stock.clear();
      for (const row of a.rows) c.stock.set(row.variantId, row);
      Object.assign(c, { seq: a.seq, since: a.now, last: a });
      return a;
    },
    async giveBack() {
      const o = await c.own();
      const r2 = await holds.releasePairs(o.device, c.last.seq, c.last.excess);
      if (r2.ok) c.seq = r2.seq;
      return r2;
    },
    held: (variantId) => c.stock.get(String(variantId))?.held ?? 0,
    /** A bill as the browser would build it. */
    bill(lines, more = {}) {
      const w = c.workspace;
      const stamp = JSON.parse(Buffer.from(w.stamp.split(".")[0], "base64url").toString());
      const rows = lines.map(([variantId, quantity, x = {}]) => {
        const { p, v } = c.products.get(String(variantId));
        return { item: shared.itemOfVariant(p, v), sig: v.sig, quantity, unitPricePaise: null, discount: NO_DISCOUNT, ...x };
      });
      const { totals } = priceSale({ lines: rows.map((l) => ({ quantity: l.quantity, unitPricePaise: l.unitPricePaise ?? l.item.pricePaise, discount: l.discount, gstRate: l.item.gstRate })), billDiscount: more.billDiscount ?? NO_DISCOUNT, taxMode: stamp.taxMode, supplyType: supplyTypeOf(stamp.chargesGst, stamp.state, ""), roundOff: stamp.roundOff });
      const sequence = ++c.sequence;
      for (const l of rows) c.unsynced[l.item.variantId] = (c.unsynced[l.item.variantId] ?? 0) + l.quantity;
      return {
        v: 1, type: "sale", operationId: randomUUID(), reference: shared.offlineReference(w.branch.code, r.device.number, sequence), sequence, shopId: w.shop.id, branchId: w.branch.id, deviceId: id, userId: w.user.id, cashierName: userName,
        soldAt: Date.now(), grant: w.grant, stamp: w.stamp, heldBillId: "", lines: rows, billDiscount: NO_DISCOUNT, customer: null, placeOfSupply: "", notes: "",
        payments: totals.totalPaise ? [{ method: "cash", amountPaise: totals.totalPaise, receivedPaise: totals.totalPaise, reference: "" }] : [], confirmed: false, totalPaise: totals.totalPaise, ...more,
      };
    },
    async send(sale, as = who) {
      const { receiveSale } = await import("@/lib/offline/sync");
      const ctx2 = await s.as(as);
      const result = await receiveSale({ userId: ctx2.userId, name: `Test ${as}`, shopId: ctx2.shop.id, ctx: ctx2 }, JSON.parse(JSON.stringify(sale)));
      if (result.status === "synced") for (const l of sale.lines) c.unsynced[l.item.variantId] -= l.quantity;
      return result;
    },
  };
  return c;
}

export const allow = async (s, more = {}) => {
  const { saveOfflineSettings } = await import("@/lib/offline/settings");
  const { DEFAULT_OFFLINE } = await import("@/lib/offline/shared");
  await saveOfflineSettings(await s.as("owner"), { ...DEFAULT_OFFLINE, enabled: true, requireApproval: false, ...more });
};
