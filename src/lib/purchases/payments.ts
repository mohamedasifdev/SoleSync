import "server-only";
import { Types } from "mongoose";
import { formatPaise } from "@/lib/inventory/constants";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { PurchaseInvoice, PurchaseReturn, SupplierAllocation, SupplierLedgerEntry, SupplierPayment } from "@/models/Purchasing";
import { findSupplier, oid, shopToday } from "./common";
import type { AllocationLine } from "./effects";
import { paymentParts } from "./invoices";
import { post, type PostResult } from "./posting";
import type { AdjustmentEntryInput, ApplyCreditInput, PaymentInput } from "./validation";

/**
 * The supplier account outside invoices: the opening balance plus later
 * adjustments and credit notes, less what has been paid off against it.
 * Positive: still to pay. Negative: credit the shop can use.
 */
export async function accountDue(shopId: Types.ObjectId, supplierId: Types.ObjectId) {
  const [entries, rows] = await Promise.all([
    SupplierLedgerEntry.find({ shopId, supplierId, type: { $in: ["opening", "adjustment", "credit_note"] } }).select("amountPaise").lean(),
    SupplierAllocation.find({ shopId, supplierId, $or: [{ targetType: "account" }, { sourceType: "account" }] }).lean(),
  ]);
  const net = entries.reduce((s, e) => s + e.amountPaise, 0);
  const paidOff = rows.filter((r) => r.targetType === "account").reduce((s, r) => s + r.amountPaise, 0);
  const used = rows.filter((r) => r.sourceType === "account").reduce((s, r) => s + r.amountPaise, 0);
  return net - paidOff + used;
}

type Allocations = { invoiceId: string; amount: number }[];

/** Checks each allocation against what that bill still owes. */
async function checkAllocations(ctx: WorkspaceContext, supplierId: Types.ObjectId, wanted: Allocations, available: number, allowAccount = true) {
  const list = wanted.filter((a) => a.amount > 0);
  const total = list.reduce((s, a) => s + a.amount, 0);
  if (total > available) return { ok: false as const, field: "allocations", message: `You are allocating ${formatPaise(total)}, more than the ${formatPaise(available)} available.` };
  const invoices = await PurchaseInvoice.find({ shopId: ctx.shop.id, supplierId, status: "confirmed", _id: { $in: list.filter((a) => a.invoiceId !== "account").map((a) => oid(a.invoiceId)) } }).lean();
  const byId = new Map(invoices.map((i) => [String(i._id), i]));
  const rows: Pick<AllocationLine, "targetType" | "targetId" | "amountPaise">[] = [];
  for (const a of list) {
    if (a.invoiceId === "account") {
      const due = allowAccount ? Math.max(0, await accountDue(ctx.shop.id, supplierId)) : 0;
      if (a.amount > due) return { ok: false as const, field: "allocations", message: `Only ${formatPaise(due)} of the opening balance is still to pay.` };
      rows.push({ targetType: "account", targetId: null, amountPaise: a.amount });
      continue;
    }
    const invoice = byId.get(a.invoiceId);
    if (!invoice) return { ok: false as const, field: "allocations", message: "An invoice in this allocation was not found or has been cancelled." };
    if (a.amount > invoice.outstandingPaise) {
      return { ok: false as const, field: "allocations", message: `${invoice.number} has only ${formatPaise(invoice.outstandingPaise)} outstanding.` };
    }
    rows.push({ targetType: "invoice", targetId: invoice._id, amountPaise: a.amount });
  }
  return { ok: true as const, rows, total };
}

export async function recordPayment(ctx: WorkspaceContext, input: PaymentInput, actorName: string): Promise<PostResult> {
  if (!can(ctx, "purchases.finance")) return { ok: false, message: "Only the shop owner can record payments." };
  const supplier = await findSupplier(ctx, input.supplierId);
  if (!supplier) return { ok: false, field: "supplierId", message: "This supplier was not found." };
  if (input.date > (await shopToday(ctx))) return { ok: false, field: "date", message: "The payment date cannot be in the future." };
  return post(ctx, { supplierId: supplier._id, type: "payment", requestKey: input.requestKey, actorName }, async () => {
    const checked = await checkAllocations(ctx, supplier._id, input.allocations, input.amount);
    if (!checked.ok) return checked;
    const parts = await paymentParts(ctx, supplier, {
      date: input.date,
      amountPaise: input.amount,
      method: input.method,
      reference: input.reference,
      notes: input.notes,
      allocations: checked.rows,
      actorName,
    });
    if (!parts.ok) return parts;
    const advance = input.amount - checked.total;
    return {
      type: "payment",
      label: `${parts.payment.number} to ${supplier.name}`,
      result: { id: parts.payment._id, message: `${parts.payment.number} recorded${advance > 0 ? `; ${formatPaise(advance)} kept as advance` : ""}.` },
      payload: { payment: parts.payment, allocations: parts.allocations, ledger: [parts.ledger] },
    };
  });
}

/** Puts an advance, a return credit or an account credit against bills. The balance does not change. */
export async function applyCredit(ctx: WorkspaceContext, input: ApplyCreditInput, actorName: string): Promise<PostResult> {
  if (!can(ctx, "purchases.finance")) return { ok: false, message: "Only the shop owner can allocate credit." };
  const supplier = await findSupplier(ctx, input.supplierId);
  if (!supplier) return { ok: false, message: "This supplier was not found." };
  return post(ctx, { supplierId: supplier._id, type: "credit_apply", requestKey: input.requestKey, actorName }, async () => {
    const own = { shopId: ctx.shop.id, supplierId: supplier._id };
    let available = 0;
    let sourceId: Types.ObjectId | null = null;
    let label = supplier.name;
    if (input.sourceType === "account") available = Math.max(0, -(await accountDue(ctx.shop.id, supplier._id)));
    else {
      if (!input.sourceId) return { ok: false, message: "Choose the credit to use." };
      sourceId = oid(input.sourceId);
      const source =
        input.sourceType === "payment"
          ? await SupplierPayment.findOne({ ...own, _id: sourceId, status: "posted" }).select("number unallocatedPaise").lean()
          : await PurchaseReturn.findOne({ ...own, _id: sourceId, status: "posted" }).select("number unallocatedPaise").lean();
      if (!source) return { ok: false, message: "That credit was not found." };
      available = source.unallocatedPaise;
      label = source.number;
    }
    const checked = await checkAllocations(ctx, supplier._id, input.allocations, available, input.sourceType !== "account");
    if (!checked.ok) return checked;
    if (checked.total === 0) return { ok: false, field: "allocations", message: "Enter an amount for at least one bill." };
    return {
      type: "credit_apply",
      label,
      result: { id: sourceId ?? supplier._id, message: `${formatPaise(checked.total)} credit applied.` },
      payload: { allocations: checked.rows.map((r) => ({ ...r, sourceType: input.sourceType, sourceId })) },
    };
  });
}

export async function voidPayment(ctx: WorkspaceContext, paymentId: string, reason: string, requestKey: string, actorName: string): Promise<PostResult> {
  if (!can(ctx, "purchases.finance")) return { ok: false, message: "Only the shop owner can reverse payments." };
  const payment = Types.ObjectId.isValid(paymentId) ? await SupplierPayment.findOne({ _id: oid(paymentId), shopId: ctx.shop.id }).lean() : null;
  if (!payment) return { ok: false, message: "This payment was not found." };
  const today = await shopToday(ctx);
  return post(ctx, { supplierId: payment.supplierId, type: "payment_void", requestKey, actorName }, async () => {
    const fresh = await SupplierPayment.findOne({ _id: payment._id, shopId: ctx.shop.id }).lean();
    if (!fresh || fresh.status !== "posted") return { ok: false, message: "This payment is already reversed." };
    const rows = await SupplierAllocation.find({ shopId: ctx.shop.id, supplierId: fresh.supplierId, sourceType: "payment", sourceId: fresh._id }).lean();
    const net = new Map<string, AllocationLine>();
    for (const r of rows) {
      const k = `${r.targetType}:${r.targetId}`;
      const at = net.get(k) ?? { sourceType: "payment" as const, sourceId: fresh._id, targetType: r.targetType, targetId: r.targetId, amountPaise: 0 };
      at.amountPaise -= r.amountPaise;
      net.set(k, at);
    }
    return {
      type: "payment_void",
      label: fresh.number,
      result: { id: fresh._id, message: `${fresh.number} reversed. The bills it paid are outstanding again.` },
      payload: {
        voidPayment: { id: fresh._id, reason },
        allocations: [...net.values()].filter((a) => a.amountPaise !== 0),
        ledger: [{ date: today, type: "payment_void", amountPaise: fresh.amountPaise, refId: fresh._id, refNumber: fresh.number, note: reason }],
      },
    };
  });
}

/** A credit note from the supplier, or a correction of the balance, as its own ledger entry. */
export async function adjustBalance(ctx: WorkspaceContext, input: AdjustmentEntryInput, actorName: string): Promise<PostResult> {
  if (!can(ctx, "purchases.finance")) return { ok: false, message: "Only the shop owner can adjust supplier balances." };
  const supplier = await findSupplier(ctx, input.supplierId);
  if (!supplier) return { ok: false, message: "This supplier was not found." };
  if (input.date > (await shopToday(ctx))) return { ok: false, field: "date", message: "The date cannot be in the future." };
  return post(ctx, { supplierId: supplier._id, type: "adjustment", requestKey: input.requestKey, actorName }, async () => ({
    type: "adjustment",
    label: supplier.name,
    result: { id: supplier._id, message: input.kind === "credit_note" ? "Credit note recorded." : "Balance adjusted." },
    payload: {
      ledger: [
        {
          date: input.date,
          type: input.kind === "credit_note" ? "credit_note" : "adjustment",
          amountPaise: input.kind === "increase" ? input.amount : -input.amount,
          refId: null,
          refNumber: input.reference,
          note: input.reason,
        },
      ],
    },
  }));
}
