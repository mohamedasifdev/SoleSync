import "server-only";
import { Types } from "mongoose";
import type { StockLineInput } from "@/lib/inventory/engine";
import { formatPaise } from "@/lib/inventory/constants";
import { deviceHere } from "@/lib/offline/here";
import { actingBranch } from "@/lib/purchases/common";
import { MAX_DOCUMENT_TOTAL } from "@/lib/purchases/constants";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { HeldBill, Sale, SalePosting, type Cart, type CashEntryDoc, type HeldBillDoc, type OfflineOrigin, type SaleDoc, type SaleLine, type SalePaymentLine, type SalePayload } from "@/models/Sales";
import { billingSetup, customerSnapshot, discountLimitBp, itemLabel, itemOf, loadSellables, mayChangePrice, oid, refuse, sellerSnapshot, supplyType, unitCosts, type BillingSetup, type Refusal, type Sellable } from "./common";
import { payLabel } from "./constants";
import { runSaleOperation, type SaleOutcome, type SalePlan } from "./posting";
import { effectiveDiscountBp, priceSale, type SaleAmounts, type SaleTotals } from "./pricing";
import type { CompleteSaleInput, PaymentInput } from "./validation";

/** Completing a sale. Prices, discounts, tax, limits and stock all come from the shop's records. */

export type ResolvedCart = { items: (Sellable & { quantity: number; unitPricePaise: number })[]; amounts: SaleAmounts[]; totals: SaleTotals; discountBp: number; changedPrice: boolean };

/** MRP includes GST, so where GST is added to the price the sum is checked too (a paisa of rounding per pair aside). */
export function aboveMrp(items: Pick<Sellable, "mrpPaise" | "articleNumber" | "colour" | "size">[], quantities: number[], amounts: SaleAmounts[]) {
  const i = items.findIndex((s, n) => s.mrpPaise > 0 && amounts[n].totalPaise > (s.mrpPaise + 1) * quantities[n]);
  return i < 0 ? null : refuse(`With GST, ${itemLabel(items[i])} comes to more than its MRP of ${formatPaise(items[i].mrpPaise)}. Correct its price or give a discount.`);
}

/** Prices a cart from the shop's own records and checks what may be sold. Limits are checked by the caller. */
export async function resolveCart(ctx: WorkspaceContext, setup: BillingSetup, branchId: string, cart: Cart, opts: { stock: boolean; holder?: Types.ObjectId | null }): Promise<({ ok: true } & ResolvedCart) | Refusal> {
  const sellables = await loadSellables(ctx, branchId, cart.lines.map((l) => l.variantId), opts.holder);
  const items: ResolvedCart["items"] = [];
  for (const l of cart.lines) {
    const s = sellables.get(l.variantId);
    if (!s) return refuse("A product on this bill no longer exists. Remove it and try again.", { code: "changed" });
    if (s.status !== "ok") return refuse(`${itemLabel(s)} is no longer for sale. Remove it from the bill.`, { code: "changed" });
    if (opts.stock && s.available < l.quantity) return refuse(s.available ? `Only ${s.available} left of ${itemLabel(s)}.` : `${itemLabel(s)} is out of stock at this branch.`, { code: "changed" });
    const unitPricePaise = l.unitPricePaise ?? s.pricePaise;
    if (s.mrpPaise > 0 && unitPricePaise > s.mrpPaise) return refuse(`${itemLabel(s)} cannot be sold above its MRP of ${formatPaise(s.mrpPaise)}.`);
    if (l.discount.kind === "amount" && l.discount.value > unitPricePaise * l.quantity) return refuse(`The discount on ${itemLabel(s)} is more than its price.`);
    items.push({ ...s, quantity: l.quantity, unitPricePaise });
  }
  const { lines: amounts, totals } = priceSale({
    lines: items.map((s, i) => ({ quantity: s.quantity, unitPricePaise: s.unitPricePaise, discount: cart.lines[i].discount, gstRate: s.gstRate })),
    billDiscount: cart.billDiscount,
    taxMode: setup.settings.taxMode,
    supplyType: supplyType(setup, cart.placeOfSupply),
    roundOff: setup.settings.roundOff,
  });
  const over = aboveMrp(items, items.map((s) => s.quantity), amounts);
  if (over) return over;
  if (totals.totalPaise > MAX_DOCUMENT_TOTAL) return refuse("This bill is too large.");
  if (cart.billDiscount.kind === "amount" && cart.billDiscount.value > totals.grossPaise - totals.discountPaise) return refuse("The bill discount is more than the bill.");
  const discountBp = effectiveDiscountBp(items.map((s, i) => ({ listPaise: s.pricePaise, quantity: s.quantity, netPaise: amounts[i].grossPaise - amounts[i].discountPaise - amounts[i].billDiscountPaise })));
  return { ok: true, items, amounts, totals, discountBp, changedPrice: items.some((s) => s.unitPricePaise !== s.pricePaise) };
}

/** The parts of a cart that an approval covers. */
export const cartFingerprint = (c: Cart) =>
  JSON.stringify([c.lines.map((l) => [l.variantId, l.quantity, l.unitPricePaise, l.discount.kind, l.discount.value]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))), c.billDiscount.kind, c.billDiscount.value]);

export const percentText = (bp: number) => `${bp / 100}%`;

/** Whether this member may give this cart's discount and prices, on their own authority or an approval. */
export function checkAuthority(ctx: WorkspaceContext, setup: BillingSetup, cart: Cart, resolved: ResolvedCart, held: HeldBillDoc | null): { ok: true; approvedBy: string } | Refusal {
  const limit = discountLimitBp(ctx, setup.settings);
  const priceOk = !resolved.changedPrice || mayChangePrice(ctx, setup.settings);
  if (resolved.discountBp <= limit && priceOk) return { ok: true, approvedBy: "" };
  const approval = held?.approval;
  if (approval?.status === "approved" && resolved.discountBp <= approval.discountBp && cartFingerprint(held!.cart) === cartFingerprint(cart)) return { ok: true, approvedBy: approval.byName };
  if (!priceOk) return refuse("You do not have permission to change prices.");
  return refuse(`${limit ? `You can give up to ${percentText(limit)} discount.` : "You do not have permission to give a discount."} Hold the bill and send it for approval, or remove the discount.`, { code: "needs_approval" });
}

/** Checks the money taken against the amount due and records it as the cashier described it. */
export function settle(input: PaymentInput[], duePaise: number, confirmed: boolean): { ok: true; payments: SalePaymentLine[] } | Refusal {
  const given = input.filter((p) => p.amount > 0);
  const total = given.reduce((s, p) => s + p.amount, 0);
  if (duePaise === 0) return given.length ? refuse("Nothing is due, so no payment is needed.") : { ok: true, payments: [] };
  if (total !== duePaise) return refuse(total < duePaise ? `${formatPaise(duePaise - total)} is still to be paid.` : `The payments are ${formatPaise(total - duePaise)} more than the amount due.`, { field: "payments" });
  if (new Set(given.map((p) => `${p.method}:${p.reference}`)).size !== given.length) return refuse("The same payment is listed twice. Combine them, or add a different reference to each.", { field: "payments" });
  const payments: SalePaymentLine[] = [];
  for (const p of given) {
    const received = p.method === "cash" ? (p.received ?? p.amount) : p.amount;
    if (received < p.amount) return refuse(`The cash received is ${formatPaise(p.amount - received)} short.`, { field: "payments" });
    // Nothing here checks with a bank or UPI, so the record says a person confirmed it.
    payments.push({ method: p.method, amountPaise: p.amount, reference: p.reference, receivedPaise: received, changePaise: received - p.amount, verification: "manual" });
  }
  if (payments.some((p) => p.method !== "cash") && !confirmed) return refuse(`Confirm that the ${payLabel(payments.find((p) => p.method !== "cash")!.method)} payment has arrived.`, { field: "confirmed" });
  return { ok: true, payments };
}

export const saleLine = (s: Sellable & { quantity: number; unitPricePaise: number }, amounts: SaleAmounts, discount: SaleLine["discount"], cost: Pick<SaleLine, "costPaise" | "costSource">, priceKept = false): SaleLine => ({
  ...itemOf(s),
  ...amounts,
  ...cost,
  quantity: s.quantity,
  hsnCode: s.hsnCode,
  gstRate: s.gstRate,
  mrpPaise: s.mrpPaise,
  listPricePaise: s.pricePaise,
  unitPricePaise: s.unitPricePaise,
  discount,
  priceKept,
});

export const stockLine = (s: Parameters<typeof itemOf>[0], branch: { id: string; name: string }, type: "sale" | "return", delta: number, lowStockThreshold?: number): StockLineInput => ({
  branchId: oid(branch.id),
  variantId: s.variantId,
  productId: s.productId,
  type,
  delta,
  lowStockThreshold,
  snapshot: { productName: s.productName, articleNumber: s.articleNumber, sku: s.sku, size: s.size, colour: s.colour, branchName: branch.name },
});

export type CashRow = SalePayload["cash"][number];
export const cashRow = (base: Omit<CashRow, "direction" | "method" | "amountPaise" | "reference" | "verification">, direction: CashEntryDoc["direction"], p: { method: CashEntryDoc["method"]; amountPaise: number; reference: string }): CashRow => ({ ...base, direction, method: p.method, amountPaise: p.amountPaise, reference: p.reference, verification: "manual" });

const pairs = (n: number) => `${n} ${n === 1 ? "pair" : "pairs"}`;

export type SaleParts = {
  /** The business date of the sale. */
  date: string;
  documentType: SaleDoc["documentType"];
  taxMode: SaleDoc["taxMode"];
  supplyType: SaleDoc["supplyType"];
  placeOfSupply: string;
  branch: { id: string; name: string };
  seller: SaleDoc["seller"];
  customer: { id: Types.ObjectId; snapshot: NonNullable<SaleDoc["customer"]> } | null;
  cashier: { id: string; name: string };
  recordedBy: { id: string; name: string };
  items: ResolvedCart["items"];
  amounts: SaleAmounts[];
  totals: SaleTotals;
  discounts: SaleLine["discount"][];
  billDiscount: SaleLine["discount"];
  costs: Awaited<ReturnType<typeof unitCosts>>;
  payments: SalePaymentLine[];
  approvedBy: string;
  notes: string;
  heldBillId: Types.ObjectId | null;
  /** The offline counter whose set-aside pairs this bill may use. */
  holder: Types.ObjectId | null;
  /** Set on bills made without internet, which use those pairs first. */
  offline?: OfflineOrigin;
};

/** The bill, its money and its stock change, for a checked cart. Used by the counter and by bills made offline. */
export function saleRecords(ctx: WorkspaceContext, o: SaleParts): SalePlan {
  const saleId = new Types.ObjectId();
  return {
    ok: true,
    date: o.date,
    series: ["INV"],
    build: ([number]) => {
      const sale: NonNullable<SalePayload["sale"]> = {
        _id: saleId,
        shopId: ctx.shop.id,
        branchId: oid(o.branch.id),
        branchName: o.branch.name,
        number,
        date: o.date,
        documentType: o.documentType,
        seller: o.seller,
        customerId: o.customer?.id ?? null,
        customer: o.customer?.snapshot ?? null,
        cashierId: oid(o.cashier.id),
        cashierName: o.cashier.name,
        lines: o.items.map((s, i) => saleLine(s, o.amounts[i], o.discounts[i], o.costs.get(String(s.variantId))!)),
        billDiscount: o.billDiscount,
        taxMode: o.taxMode,
        supplyType: o.supplyType,
        placeOfSupply: o.placeOfSupply,
        totals: o.totals,
        payments: o.payments,
        discountApprovedBy: o.approvedBy,
        notes: o.notes,
        heldBillId: o.heldBillId,
        exchangeOf: null,
        ...(o.offline ? { offline: o.offline } : {}),
      };
      const cash = { shopId: ctx.shop.id, branchId: sale.branchId, date: o.date, saleId, returnId: null, documentNumber: number, recordedBy: oid(o.recordedBy.id), recordedByName: o.recordedBy.name };
      return {
        payload: {
          sale,
          cash: o.payments.map((p) => cashRow(cash, "in", p as SalePaymentLine & { method: CashEntryDoc["method"] })),
          stock: { lines: o.items.map((s) => ({ ...stockLine(s, o.branch, "sale", -s.quantity, s.lowStockThreshold), holder: o.holder, holdFirst: Boolean(o.offline) })), reason: "", reference: number },
          heldBillId: o.heldBillId,
        },
        result: { id: saleId, number, message: `Bill ${number} completed.` },
        audit: { change: o.offline ? "synchronized offline bill" : "billed", label: `${number} (${pairs(o.totals.quantity)}, ${formatPaise(o.totals.totalPaise)})` },
      };
    },
  };
}

export async function completeSale(ctx: WorkspaceContext, input: CompleteSaleInput, actorName: string): Promise<SaleOutcome> {
  const branch = actingBranch(ctx, input.branchId);
  if (!branch) return refuse("You cannot bill at this branch.");
  // A held bill can be billed once, whoever resumes it, so its id is the key.
  const key = input.heldBillId ? `held:${input.heldBillId}` : `sale:${input.requestKey}`;
  const result = await runSaleOperation(ctx, { kind: "sale", key, requestKey: input.requestKey, actorName }, async () => {
    const setup = await billingSetup(ctx);
    let held: HeldBillDoc | null = null;
    if (input.heldBillId) {
      held = await findHeld(ctx, input.heldBillId);
      if (!held || held.status !== "held") return refuse("This held bill is no longer open. Start a new bill.");
      if (String(held.branchId) !== branch.id) return refuse("This bill was held at another branch.");
    }
    const holder = await deviceHere(ctx, branch.id);
    const resolved = await resolveCart(ctx, setup, branch.id, input.cart, { stock: true, holder });
    if (!resolved.ok) return resolved;
    const authority = checkAuthority(ctx, setup, input.cart, resolved, held);
    if (!authority.ok) return authority;
    const { items, amounts, totals } = resolved;
    if (totals.totalPaise !== input.expectedTotalPaise) return refuse(`Prices changed while you were billing. The total is now ${formatPaise(totals.totalPaise)}. Check the bill and take payment again.`, { code: "changed" });
    const paid = settle(input.payments, totals.totalPaise, input.confirmed);
    if (!paid.ok) return paid;
    const customer = input.cart.customerId ? await customerSnapshot(ctx, input.cart.customerId) : null;
    if (input.cart.customerId && !customer) return refuse("This customer was not found. Choose the customer again.");
    const [costs, seller] = await Promise.all([unitCosts(ctx, items, setup.chargesGst), sellerSnapshot(ctx, setup, branch.id)]);

    return saleRecords(ctx, {
      date: setup.today,
      documentType: setup.documentType,
      taxMode: setup.settings.taxMode,
      supplyType: supplyType(setup, input.cart.placeOfSupply),
      placeOfSupply: input.cart.placeOfSupply || setup.state,
      branch,
      seller,
      customer,
      cashier: { id: ctx.userId, name: actorName },
      recordedBy: { id: ctx.userId, name: actorName },
      items,
      amounts,
      totals,
      discounts: input.cart.lines.map((l) => l.discount),
      billDiscount: input.cart.billDiscount,
      costs,
      payments: paid.payments,
      approvedBy: authority.approvedBy,
      notes: input.cart.notes,
      heldBillId: held?._id ?? null,
      holder,
    });
  });
  if (result.ok && result.replayed) {
    // The first attempt went through although its answer was lost. If the cart was changed since, say so instead of passing the old bill off as this one.
    const saved = await Sale.findOne({ _id: oid(result.id), shopId: ctx.shop.id }).select("lines.variantId lines.quantity totals").lean();
    const same = saved && saved.totals.totalPaise === input.expectedTotalPaise && saved.lines.length === input.cart.lines.length && saved.lines.every((l) => input.cart.lines.some((c) => c.variantId === String(l.variantId) && c.quantity === l.quantity));
    if (!same) return refuse(`Your earlier attempt was saved as ${result.number}, before this bill was changed. Clear this bill, then make a new one for anything still to be sold.`);
  }
  return result;
}

/** A held bill this member may open: their own, or any at their branches for managers and owners. */
export async function findHeld(ctx: WorkspaceContext, id: string): Promise<HeldBillDoc | null> {
  if (!Types.ObjectId.isValid(id)) return null;
  const branchIds = ctx.branches.filter((b) => b.status === "active").map((b) => oid(b.id));
  return HeldBill.findOne({ _id: oid(id), shopId: ctx.shop.id, branchId: { $in: branchIds }, ...(ctx.role === "staff" ? { createdBy: oid(ctx.userId) } : {}) }).lean();
}

/** True once a held bill has been billed, even if its own record has not caught up. */
export const heldAlreadyBilled = (shopId: Types.ObjectId, id: string) => SalePosting.exists({ shopId, key: `held:${id}`, status: { $in: ["pending", "applied"] } });
