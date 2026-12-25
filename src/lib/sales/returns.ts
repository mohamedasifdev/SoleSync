import "server-only";
import { Types } from "mongoose";
import type { StockLineInput } from "@/lib/inventory/engine";
import { formatPaise } from "@/lib/inventory/constants";
import { actingBranch } from "@/lib/purchases/common";
import { returnValue } from "@/lib/purchases/money";
import { branchScope, can, type WorkspaceContext } from "@/lib/rbac/context";
import { Sale, type CashEntryDoc, type ReturnLine, type ReturnTotals, type SaleDoc, type SaleLine, type SalePayload, type SalePaymentLine } from "@/models/Sales";
import { billingSetup, itemLabel, itemOf, loadSellables, mayTakeReturns, oid, refuse, sellerSnapshot, supplyType, unitCosts, type BillingSetup, type Refusal, type Sellable } from "./common";
import { aboveMrp, cashRow, saleLine, settle, stockLine } from "./billing";
import { EXCHANGE_CREDIT } from "./constants";
import { runSaleOperation, type SaleOutcome } from "./posting";
import { priceSale, reverseLine, type Discount, type SaleAmounts, type SaleTotals } from "./pricing";
import type { CancelSaleInput, ExchangeInput, ExchangeQuoteInput, ReturnInput } from "./validation";

/**
 * Returns, exchanges and cancellations. Each adds a record that reverses part
 * or all of a bill; the bill itself is never edited. Refunds come from what the
 * customer actually paid for each pair, after every discount and with its tax,
 * so refunds can never add up to more than the bill.
 */

const NOT_FOUND = refuse("This bill was not found at your branches.");
const NO_RETURNS = refuse("You are not allowed to take returns. Ask a manager or the owner.");
const pairs = (n: number) => `${n} ${n === 1 ? "pair" : "pairs"}`;

/** A bill at one of the member's branches. */
export function findSale(ctx: WorkspaceContext, saleId: string): Promise<SaleDoc | null> {
  if (!Types.ObjectId.isValid(saleId)) return Promise.resolve(null);
  return Sale.findOne({ ...branchScope(ctx), _id: oid(saleId) }).lean();
}

export const returnedQty = (sale: Pick<SaleDoc, "returned">, line: number) => sale.returned.find((r) => r.line === line)?.quantity ?? 0;

/** The lines coming back, valued from the original bill, or why they cannot be returned. */
function planReturn(sale: SaleDoc, wanted: ReturnInput["lines"]): { ok: true; lines: ReturnLine[]; totals: ReturnTotals } | Refusal {
  if (sale.status === "cancelled") return refuse("This bill was cancelled, so nothing on it can be returned.");
  const lines: ReturnLine[] = [];
  for (const w of [...wanted].sort((a, b) => a.line - b.line)) {
    const sold = sale.lines[w.line];
    if (!sold) return refuse("One of these lines is not on the bill.");
    const already = returnedQty(sale, w.line);
    const left = sold.quantity - already;
    if (w.quantity > left) return refuse(left ? `Only ${pairs(left)} of ${itemLabel(sold)} can still be returned.` : `${itemLabel(sold)} has already been returned.`);
    lines.push(returnLine(sold, w.line, already, w.quantity, w.reason, w.condition));
  }
  return { ok: true, lines, totals: totalsOf(lines) };
}

const returnLine = (sold: SaleLine, line: number, already: number, quantity: number, reason: ReturnLine["reason"], condition: ReturnLine["condition"]): ReturnLine => ({
  ...itemOf(sold),
  ...reverseLine(sold, already, quantity),
  line,
  quantity,
  gstRate: sold.gstRate,
  hsnCode: sold.hsnCode,
  reason,
  condition,
  restocked: condition === "resellable",
  costPaise: sold.costPaise,
  costSource: sold.costSource,
});

function totalsOf(lines: ReturnLine[]): ReturnTotals {
  const sum = (k: "quantity" | "refundPaise" | "taxablePaise" | "cgstPaise" | "sgstPaise" | "igstPaise") => lines.reduce((s, l) => s + l[k], 0);
  const t = { quantity: sum("quantity"), refundPaise: sum("refundPaise"), taxablePaise: sum("taxablePaise"), cgstPaise: sum("cgstPaise"), sgstPaise: sum("sgstPaise"), igstPaise: sum("igstPaise") };
  return { ...t, roundOffPaise: t.refundPaise - t.taxablePaise - t.cgstPaise - t.sgstPaise - t.igstPaise };
}

/** One stock line per size and colour, whatever moves in and out of it; the engine takes each only once. */
function stockChanges(branch: { id: string; name: string }, back: ReturnLine[], out: (Sellable & { quantity: number })[]): StockLineInput[] {
  const net = new Map<string, { item: Parameters<typeof itemOf>[0]; delta: number; threshold?: number }>();
  for (const l of back.filter((x) => x.restocked)) net.set(String(l.variantId), { item: l, delta: (net.get(String(l.variantId))?.delta ?? 0) + l.quantity });
  for (const s of out) net.set(String(s.variantId), { item: s, delta: (net.get(String(s.variantId))?.delta ?? 0) - s.quantity, threshold: s.lowStockThreshold });
  return [...net.values()].filter((n) => n.delta !== 0).map((n) => stockLine(n.item, branch, n.delta < 0 ? "sale" : "return", n.delta, n.threshold));
}

export async function createReturn(ctx: WorkspaceContext, input: ReturnInput, actorName: string): Promise<SaleOutcome> {
  const sale = await findSale(ctx, input.saleId);
  if (!sale) return NOT_FOUND;
  const branch = actingBranch(ctx, input.branchId);
  if (!branch) return refuse("You cannot take returns at this branch.");
  return runSaleOperation(ctx, { kind: "return", key: `return:${input.requestKey}`, requestKey: input.requestKey, saleId: sale._id, actorName }, async () => {
    const setup = await billingSetup(ctx);
    if (!mayTakeReturns(ctx, setup.settings)) return NO_RETURNS;
    const current = (await findSale(ctx, input.saleId))!;
    const plan = planReturn(current, input.lines);
    if (!plan.ok) return plan;
    const refunds = plan.totals.refundPaise > 0 ? [{ method: input.refund.method, amountPaise: plan.totals.refundPaise, reference: input.refund.reference }] : [];
    return reversal(ctx, setup, current, branch, actorName, { kind: "return", lines: plan.lines, totals: plan.totals, refunds, notes: input.notes, reason: "Customer return", change: "took a return on" });
  });
}

/** The records of a return or cancellation. */
function reversal(
  ctx: WorkspaceContext,
  setup: BillingSetup,
  sale: SaleDoc,
  branch: { id: string; name: string },
  actorName: string,
  r: { kind: "return" | "cancellation"; lines: ReturnLine[]; totals: ReturnTotals; refunds: { method: CashEntryDoc["method"]; amountPaise: number; reference: string }[]; notes: string; reason: string; change: string },
) {
  const id = new Types.ObjectId();
  const by = oid(ctx.userId);
  return {
    ok: true as const,
    date: setup.today,
    series: ["CRN" as const],
    build: ([number]: string[]) => {
      const head = returnHead(ctx, sale, branch, setup.today, id, number, actorName);
      const cash = { shopId: ctx.shop.id, branchId: oid(branch.id), date: setup.today, saleId: sale._id, returnId: id, documentNumber: number, recordedBy: by, recordedByName: actorName };
      const restocked = r.lines.filter((l) => l.restocked).reduce((s, l) => s + l.quantity, 0);
      const refund = formatPaise(r.totals.refundPaise);
      return {
        payload: {
          salesReturn: { ...head, kind: r.kind, lines: r.lines, totals: r.totals, refunds: r.refunds, exchange: null, notes: r.notes },
          cash: r.refunds.map((x) => cashRow(cash, "out", x)),
          stock: { lines: stockChanges(branch, r.lines, []), reason: r.reason, reference: number },
        },
        result: {
          id,
          number,
          message: r.kind === "cancellation" ? `Bill ${sale.number} cancelled. Refund ${refund}.` : `Return ${number} saved. Refund ${refund}${restocked ? `; ${pairs(restocked)} back in stock` : "; nothing went back into stock"}.`,
        },
        audit: { change: r.change, label: `${sale.number} (${pairs(r.totals.quantity)}, refund ${refund})` },
      };
    },
  };
}

const returnHead = (ctx: WorkspaceContext, sale: SaleDoc, branch: { id: string; name: string }, date: string, id: Types.ObjectId, number: string, actorName: string) => ({
  _id: id,
  shopId: ctx.shop.id,
  number,
  date,
  saleId: sale._id,
  saleNumber: sale.number,
  saleDate: sale.date,
  branchId: oid(branch.id),
  branchName: branch.name,
  customerId: sale.customerId,
  customerName: sale.customer?.name ?? "",
  createdBy: oid(ctx.userId),
  createdByName: actorName,
});

/**
 * Cancels a whole bill. The money goes back the way it came in. Pairs go back
 * into stock only where someone says they are here and fit to sell.
 */
export async function cancelSale(ctx: WorkspaceContext, input: CancelSaleInput, actorName: string): Promise<SaleOutcome> {
  if (!can(ctx, "sales.cancel")) return refuse("You do not have permission to cancel bills.");
  const sale = await findSale(ctx, input.saleId);
  if (!sale) return NOT_FOUND;
  const branch = actingBranch(ctx, String(sale.branchId));
  if (!branch) return refuse("The branch of this bill is not active. Reactivate it first.");
  return runSaleOperation(ctx, { kind: "cancellation", key: `cancel:${input.requestKey}`, requestKey: input.requestKey, saleId: sale._id, actorName }, async () => {
    const setup = await billingSetup(ctx);
    const current = (await findSale(ctx, input.saleId))!;
    if (current.status === "cancelled") return refuse("This bill was already cancelled.");
    if (current.status !== "completed") return refuse("Something on this bill was already returned. Return the rest instead of cancelling.");
    if (current.exchangeOf) return refuse(`This bill came from an exchange of ${current.exchangeOf.saleNumber}. Use a return instead.`);
    if (input.conditions.length !== current.lines.length) return refuse("Say where each pair is now.");
    const lines = current.lines.map((l, i) => returnLine(l, i, 0, l.quantity, "cancelled", input.conditions[i]));
    const refunds = current.payments.filter((p) => p.method !== EXCHANGE_CREDIT).map((p) => ({ method: p.method as CashEntryDoc["method"], amountPaise: p.amountPaise, reference: p.reference }));
    return reversal(ctx, setup, current, branch, actorName, { kind: "cancellation", lines, totals: totalsOf(lines), refunds, notes: input.reason, reason: `Bill cancelled: ${input.reason}`, change: "cancelled bill" });
  });
}

// --- Exchanges ---------------------------------------------------------------------------

export type ExchangePlan = {
  back: ReturnLine[];
  credit: ReturnTotals;
  items: (Sellable & { quantity: number; unitPricePaise: number })[];
  kept: boolean[];
  discounts: Discount[];
  amounts: SaleAmounts[];
  totals: SaleTotals;
  /** Above 0: the customer pays; below 0: the shop refunds. */
  differencePaise: number;
};

/**
 * Prices an exchange. Pairs swapped for the same product keep the price that
 * was paid for them, discounts included, so changing a size or colour costs
 * nothing even if prices have moved. Anything else is at today's price.
 */
async function planExchange(ctx: WorkspaceContext, setup: BillingSetup, sale: SaleDoc, branchId: string, input: Pick<ExchangeQuoteInput, "lines" | "replacements">): Promise<({ ok: true } & ExchangePlan) | Refusal> {
  const back = planReturn(sale, input.lines);
  if (!back.ok) return back;
  const sellables = await loadSellables(ctx, branchId, input.replacements.map((r) => r.variantId));
  const inclusive = setup.settings.taxMode === "inclusive";
  const credit = back.lines.map((b) => ({ productId: String(b.productId), sold: sale.lines[b.line], from: returnedQty(sale, b.line), left: b.quantity }));

  const items: ExchangePlan["items"] = [];
  const kept: boolean[] = [];
  const discounts: Discount[] = [];
  for (const r of input.replacements) {
    const s = sellables.get(r.variantId);
    if (!s || s.status !== "ok") return refuse(s ? `${itemLabel(s)} is no longer for sale.` : "The chosen product no longer exists.");
    const coming = back.lines.filter((b) => b.restocked && String(b.variantId) === r.variantId).reduce((n, b) => n + b.quantity, 0);
    if (s.available + coming < r.quantity) return refuse(s.available ? `Only ${s.available} left of ${itemLabel(s)}.` : `${itemLabel(s)} is out of stock at this branch.`);
    let left = r.quantity;
    for (const c of credit) {
      if (!left || c.productId !== String(s.productId) || !c.left) continue;
      const n = Math.min(left, c.left);
      const net = returnValue(inclusive ? c.sold.totalPaise : c.sold.taxablePaise, c.sold.quantity, c.from, n);
      const unit = Math.max(c.sold.unitPricePaise, Math.ceil(net / n));
      items.push({ ...s, quantity: n, unitPricePaise: unit });
      discounts.push({ kind: "amount", value: unit * n - net });
      kept.push(true);
      c.from += n;
      c.left -= n;
      left -= n;
    }
    if (left) {
      items.push({ ...s, quantity: left, unitPricePaise: s.pricePaise });
      discounts.push({ kind: "percent", value: 0 });
      kept.push(false);
    }
  }
  const { lines: amounts, totals } = priceSale({
    lines: items.map((s, i) => ({ quantity: s.quantity, unitPricePaise: s.unitPricePaise, discount: discounts[i], gstRate: s.gstRate })),
    billDiscount: { kind: "percent", value: 0 },
    taxMode: setup.settings.taxMode,
    supplyType: supplyType(setup, sale.placeOfSupply),
    roundOff: setup.settings.roundOff,
    creditPaise: back.totals.refundPaise,
  });
  // A pair that keeps the price already paid was checked when it was first sold.
  const fresh = items.map((_, i) => i).filter((i) => !kept[i]);
  const over = aboveMrp(fresh.map((i) => items[i]), fresh.map((i) => items[i].quantity), fresh.map((i) => amounts[i]));
  if (over) return over;
  return { ok: true, back: back.lines, credit: back.totals, items, kept, discounts, amounts, totals, differencePaise: totals.totalPaise - back.totals.refundPaise };
}

/** What an exchange would come to, without saving anything. */
export async function quoteExchange(ctx: WorkspaceContext, input: ExchangeQuoteInput) {
  const setup = await billingSetup(ctx);
  if (!mayTakeReturns(ctx, setup.settings)) return NO_RETURNS;
  const sale = await findSale(ctx, input.saleId);
  if (!sale) return NOT_FOUND;
  if (!actingBranch(ctx, input.branchId)) return refuse("You cannot exchange at this branch.");
  const plan = await planExchange(ctx, setup, sale, input.branchId, input);
  if (!plan.ok) return plan;
  return {
    ok: true as const,
    creditPaise: plan.credit.refundPaise,
    totalPaise: plan.totals.totalPaise,
    differencePaise: plan.differencePaise,
    lines: plan.items.map((s, i) => ({ label: `${s.productName}, ${s.colour}, size ${s.size}`, quantity: s.quantity, payablePaise: plan.amounts[i].payablePaise, priceKept: plan.kept[i] })),
  };
}

export async function createExchange(ctx: WorkspaceContext, input: ExchangeInput, actorName: string): Promise<SaleOutcome> {
  const original = await findSale(ctx, input.saleId);
  if (!original) return NOT_FOUND;
  const branch = actingBranch(ctx, input.branchId);
  if (!branch) return refuse("You cannot exchange at this branch.");
  return runSaleOperation(ctx, { kind: "exchange", key: `exchange:${input.requestKey}`, requestKey: input.requestKey, saleId: original._id, actorName }, async () => {
    const setup = await billingSetup(ctx);
    if (!mayTakeReturns(ctx, setup.settings)) return NO_RETURNS;
    const sale = (await findSale(ctx, input.saleId))!;
    const plan = await planExchange(ctx, setup, sale, branch.id, input);
    if (!plan.ok) return plan;
    const { back, credit, items, amounts, totals, differencePaise } = plan;
    if (differencePaise !== input.expectedDifferencePaise) return refuse("Prices or stock changed while you were preparing this exchange. Check the amounts again.", { code: "changed" });
    const paid = settle(input.payments, Math.max(0, differencePaise), input.confirmed);
    if (!paid.ok) return paid;
    const refunds = differencePaise < 0 ? [{ method: input.refund.method, amountPaise: -differencePaise, reference: input.refund.reference }] : [];
    const [costs, seller] = await Promise.all([unitCosts(ctx, items, setup.chargesGst), sellerSnapshot(ctx, setup, branch.id)]);

    const saleId = new Types.ObjectId();
    const returnId = new Types.ObjectId();
    const by = oid(ctx.userId);
    return {
      ok: true,
      date: setup.today,
      series: ["CRN", "INV"],
      build: ([returnNumber, number]) => {
        const used = Math.min(credit.refundPaise, totals.totalPaise);
        const exchangeValue: SalePaymentLine[] = used > 0 ? [{ method: EXCHANGE_CREDIT, amountPaise: used, reference: returnNumber, receivedPaise: used, changePaise: 0, verification: "manual" }] : [];
        const replacement: NonNullable<SalePayload["sale"]> = {
          _id: saleId,
          shopId: ctx.shop.id,
          branchId: oid(branch.id),
          branchName: branch.name,
          number,
          date: setup.today,
          documentType: setup.documentType,
          seller,
          customerId: sale.customerId,
          customer: sale.customer,
          cashierId: by,
          cashierName: actorName,
          lines: items.map((s, i) => saleLine(s, amounts[i], plan.discounts[i], costs.get(String(s.variantId))!, plan.kept[i])),
          billDiscount: { kind: "percent", value: 0 },
          taxMode: setup.settings.taxMode,
          supplyType: supplyType(setup, sale.placeOfSupply),
          placeOfSupply: sale.placeOfSupply,
          totals,
          payments: [...exchangeValue, ...paid.payments],
          discountApprovedBy: "",
          notes: input.notes,
          heldBillId: null,
          exchangeOf: { saleId: sale._id, saleNumber: sale.number, returnId, returnNumber },
        };
        const cash = { shopId: ctx.shop.id, branchId: oid(branch.id), date: setup.today, recordedBy: by, recordedByName: actorName };
        const money = differencePaise > 0 ? `Customer paid ${formatPaise(differencePaise)}.` : differencePaise < 0 ? `Refunded ${formatPaise(-differencePaise)}.` : "Nothing to pay.";
        return {
          payload: {
            sale: replacement,
            salesReturn: { ...returnHead(ctx, sale, branch, setup.today, returnId, returnNumber, actorName), kind: "exchange", lines: back, totals: credit, refunds, exchange: { saleId, saleNumber: number, totalPaise: totals.totalPaise, differencePaise }, notes: input.notes },
            cash: [
              ...paid.payments.map((p) => cashRow({ ...cash, saleId, returnId, documentNumber: number }, "in", p as SalePaymentLine & { method: CashEntryDoc["method"] })),
              ...refunds.map((r) => cashRow({ ...cash, saleId: sale._id, returnId, documentNumber: returnNumber }, "out", r)),
            ],
            stock: { lines: stockChanges(branch, back, items), reason: `Exchange for ${sale.number}`, reference: number },
          },
          result: { id: returnId, number: returnNumber, message: `Exchange saved as ${returnNumber}, new bill ${number}. ${money}` },
          audit: { change: "exchanged goods on", label: `${sale.number} (new bill ${number})` },
        };
      },
    };
  });
}
