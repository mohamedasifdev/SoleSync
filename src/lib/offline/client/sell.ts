import type { CounterCart } from "@/components/sales/cart";
import { formatPaise, rupeesToPaise } from "@/lib/inventory/constants";
import { mobileKey, supplyTypeOf, type PayMethod } from "@/lib/sales/constants";
import { effectiveDiscountBp, priceSale } from "@/lib/sales/pricing";
import { itemOfVariant, OFFLINE_SCHEMA, offlineReference, type OfflineSale } from "../shared";
import { checkAccess } from "./access";
import { available } from "./catalogue";
import type { CounterDB, LocalSale } from "./db";

/**
 * Completing a sale without the server. Everything it changes here (the bill,
 * its number, the pairs it uses, the emptied cart) is one database
 * transaction: after a crash either all of it happened or none.
 */

export type SellInput = {
  requestKey: string;
  cart: CounterCart;
  payments: { method: PayMethod; amount: string; received: string; reference: string }[];
  confirmed: boolean;
  expectedTotalPaise: number;
  /** A bill held on this device that this completes. */
  heldDraft?: string;
};
export type SellResult = { ok: true; sale: LocalSale } | { ok: false; code?: "changed"; message: string };

class Stop extends Error {
  constructor(message: string, readonly changed = false) {
    super(message);
  }
}

export async function sellOffline(db: CounterDB, input: SellInput): Promise<SellResult> {
  const before = await db.sales.get(input.requestKey);
  if (before) return { ok: true, sale: before };
  // Checked before the transaction: the browser's signature check cannot run inside one.
  const access = await checkAccess(db);
  if (!access.ok) return { ok: false, message: access.message };
  const { rules, now } = access;
  const { stamp, grant } = rules;
  const { cart } = input;
  try {
    const sale = await db.transaction("rw", [db.sales, db.products, db.variants, db.stock, db.online, db.meta, db.drafts, db.held, db.events], async () => {
      // Two tabs, or a double click: the second finds what the first saved.
      const saved = await db.sales.get(input.requestKey);
      if (saved) return saved;
      const counter = (await db.read("counter"))!;
      if (!cart.lines.length) throw new Stop("The bill is empty.");
      const variants = await db.variants.bulkGet(cart.lines.map((l) => l.variantId));
      const products = await db.products.bulkGet(variants.map((v) => v?.productId ?? ""));
      const stock = await available(db, cart.lines.map((l) => l.variantId), input.requestKey);
      const lines = cart.lines.map((l, i): OfflineSale["lines"][number] => {
        const p = products[i];
        const v = p?.variants.find((x) => x.id === l.variantId);
        if (!p || !v || !v.active || p.status !== "active") throw new Stop(`${p ? `${p.name}${v ? `, size ${v.size},` : ""}` : "A product on this bill"} is no longer for sale. Remove it to continue.`, true);
        const left = stock.get(l.variantId) ?? 0;
        if (left < l.quantity) throw new Stop(`${p.name}, ${v.colour}, size ${v.size}: ${left ? `only ${left} can` : "none can"} be sold offline on this counter.`, true);
        if (l.unitPricePaise !== null && l.unitPricePaise !== v.pricePaise && !stamp.canChangePrice) throw new Stop("You cannot change prices.");
        if (l.unitPricePaise !== null && p.mrpPaise > 0 && l.unitPricePaise > p.mrpPaise) throw new Stop(`${p.name} cannot be sold above its MRP of ${formatPaise(p.mrpPaise)}.`);
        return { item: itemOfVariant(p, v), sig: v.sig, quantity: l.quantity, unitPricePaise: l.unitPricePaise, discount: l.discount };
      });
      const unit = lines.map((l) => l.unitPricePaise ?? l.item.pricePaise);
      const { lines: amounts, totals } = priceSale({
        lines: lines.map((l, i) => ({ quantity: l.quantity, unitPricePaise: unit[i], discount: l.discount, gstRate: l.item.gstRate })),
        billDiscount: cart.billDiscount, taxMode: stamp.taxMode, supplyType: supplyTypeOf(stamp.chargesGst, stamp.state, cart.placeOfSupply), roundOff: stamp.roundOff,
      });
      if (totals.totalPaise !== input.expectedTotalPaise) throw new Stop(`The bill now comes to ${formatPaise(totals.totalPaise)}. Check it, then take payment again.`, true);
      const discountBp = effectiveDiscountBp(lines.map((l, i) => ({ listPaise: l.item.pricePaise, quantity: l.quantity, netPaise: amounts[i].grossPaise - amounts[i].discountPaise - amounts[i].billDiscountPaise })));
      if (discountBp > stamp.discountLimitBp) throw new Stop("This discount is more than you can give. Approval needs the internet.");
      amounts.forEach((a, i) => {
        // GST added on top must not take a pair above its MRP.
        const mrp = lines[i].item.mrpPaise;
        if (mrp > 0 && a.totalPaise > (mrp + 1) * lines[i].quantity) throw new Stop(`${lines[i].item.productName} would cost more than its MRP of ${formatPaise(mrp)}.`);
      });

      const payments = input.payments.map((p) => {
        const amountPaise = rupeesToPaise(p.amount);
        const receivedPaise = p.method === "cash" && p.received ? rupeesToPaise(p.received) : amountPaise;
        if (amountPaise === null || receivedPaise === null || receivedPaise < amountPaise) throw new Stop("Check the payment amounts.");
        if (!grant.methods.includes(p.method)) throw new Stop("This payment method cannot be used offline.");
        if (p.method !== "cash" && !input.confirmed) throw new Stop("Tick the box once the payment has arrived.");
        return { method: p.method, amountPaise, receivedPaise, reference: p.reference.trim().slice(0, 60) };
      });
      if (payments.reduce((s, p) => s + p.amountPaise, 0) !== totals.totalPaise) throw new Stop("The payment does not match the bill.");

      const sequence = ((await db.read("sequence")) ?? 0) + 1;
      const reference = offlineReference(rules.workspace.branch.code, counter.number, sequence);
      const c = cart.customer;
      const payload: OfflineSale = {
        v: OFFLINE_SCHEMA, type: "sale", operationId: input.requestKey, reference, sequence, shopId: grant.shop, branchId: grant.branch, deviceId: grant.device, userId: grant.user, cashierName: rules.workspace.user.name,
        soldAt: now, grant: rules.grantToken, stamp: rules.stampToken, heldBillId: cart.heldId, lines, billDiscount: cart.billDiscount,
        customer: c ? { id: c.id, name: c.name.trim(), mobile: mobileKey(c.mobile) } : null, placeOfSupply: cart.placeOfSupply as OfflineSale["placeOfSupply"], notes: cart.notes, payments, confirmed: input.confirmed, totalPaise: totals.totalPaise,
      };
      const row: LocalSale = { operationId: input.requestKey, sequence, reference, payload, amounts, totals, soldAt: now, status: "pending", attempts: 0, lastTryAt: null, nextTryAt: 0, error: null, saleId: "", saleNumber: "", syncedAt: null };
      await db.sales.add(row);
      await db.write("sequence", sequence);
      const clock = await db.read("clock");
      await db.write("clock", { offset: clock?.offset ?? 0, high: Math.max(clock?.high ?? 0, now) });
      // The same sale may have been tried online; from here on this bill speaks for it.
      await db.online.delete(input.requestKey);
      await db.drafts.delete("cart");
      if (input.heldDraft) await db.held.delete(input.heldDraft);
      await db.note("sold", `${reference}, ${formatPaise(totals.totalPaise)}`);
      return row;
    });
    // Chrome and Edge may wake the page when the connection returns; the others ignore this.
    if (typeof navigator !== "undefined") void navigator.serviceWorker?.ready.then((r) => (r as unknown as { sync?: { register(tag: string): Promise<void> } }).sync?.register("solesync-bills")).catch(() => undefined);
    return { ok: true, sale };
  } catch (error) {
    if (error instanceof Stop) return { ok: false, code: error.changed ? "changed" : undefined, message: error.message };
    const name = (error as { name?: string; inner?: { name?: string } })?.inner?.name ?? (error as Error)?.name;
    if (name === "QuotaExceededError") return { ok: false, message: "This device has no space left, so the bill was not saved. Free some space, then try again." };
    console.error("[offline] sale not saved", error);
    return { ok: false, message: "The bill could not be saved on this device. Try again; it will not be saved twice." };
  }
}
