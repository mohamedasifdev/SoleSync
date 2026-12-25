"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { actorName } from "@/lib/purchases/common";
import { cancelInvoice, createInvoice } from "@/lib/purchases/invoices";
import { cancelOrder, confirmOrder, saveOrder } from "@/lib/purchases/orders";
import { adjustBalance, applyCredit, recordPayment, voidPayment } from "@/lib/purchases/payments";
import type { PostResult } from "@/lib/purchases/posting";
import { searchItems, type PickProduct } from "@/lib/purchases/queries";
import { directPurchase, receiveGoods, reverseReceipt } from "@/lib/purchases/receiving";
import { createReturn, recordRefund, reverseReturn } from "@/lib/purchases/returns";
import { createSupplier, deleteSupplier, setSupplierArchived, updateSupplier } from "@/lib/purchases/suppliers";
import {
  adjustmentEntrySchema,
  applyCreditSchema,
  directSchema,
  invoiceSchema,
  orderSchema,
  paymentSchema,
  reasonSchema,
  receiveSchema,
  refundSchema,
  returnSchema,
  supplierCreateSchema,
  supplierSchema,
} from "@/lib/purchases/validation";
import { objectIdString } from "@/lib/inventory/validation";
import { authorize, type WorkspaceContext } from "@/lib/rbac/context";
import type { Permission } from "@/lib/rbac/permissions";

/**
 * Supplier and purchase server actions. Each authorizes from the session and
 * workspace slug, checks its permission, validates the input, then calls the
 * shop-scoped service (which checks branch access and the records).
 */

export type PurchaseResult = { ok: boolean; message?: string; fieldErrors?: Record<string, string | undefined>; id?: string };

async function run<S extends z.ZodType>(
  slug: unknown,
  permission: Permission,
  schema: S,
  input: unknown,
  op: (ctx: WorkspaceContext, data: z.output<S>, name: string) => Promise<PostResult>,
  label: string,
): Promise<PurchaseResult> {
  try {
    await connectDB();
    const auth = await authorize(slug, permission);
    if (!auth.ok) return { ok: false, message: auth.message };
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0] ?? "form")] ??= issue.message;
      return { ok: false, fieldErrors, message: parsed.error.issues[0]?.message ?? "Check the highlighted fields." };
    }
    const result = await op(auth.ctx, parsed.data, await actorName(auth.ctx));
    if (!result.ok) return { ok: false, message: result.message, fieldErrors: result.field ? { [result.field]: result.message } : undefined };
    refresh();
    return { ok: true, message: result.message, id: result.id };
  } catch (error) {
    console.error(`[purchase action] ${label}`, error);
    // The request key makes a retry safe: an operation is never applied twice.
    return { ok: false, message: "Something went wrong while saving. Try again; nothing will be recorded twice." };
  }
}

const id = objectIdString;
const idInput = z.object({ id });

// --- Suppliers ---------------------------------------------------------------------

export async function createSupplierAction(slug: string, input: unknown) {
  return run(slug, "suppliers.manage", supplierCreateSchema, input, createSupplier, "create supplier");
}
export async function updateSupplierAction(slug: string, supplierId: string, input: unknown) {
  return run(slug, "suppliers.manage", supplierSchema.extend({ id }), { ...(input as object), id: supplierId }, (ctx, d) => updateSupplier(ctx, d.id, d), "update supplier");
}
export async function archiveSupplierAction(slug: string, supplierId: string, archived: boolean) {
  return run(slug, "suppliers.manage", idInput.extend({ archived: z.boolean() }), { id: supplierId, archived }, (ctx, d) => setSupplierArchived(ctx, d.id, d.archived), "archive supplier");
}
export async function deleteSupplierAction(slug: string, supplierId: string) {
  return run(slug, "suppliers.manage", idInput, { id: supplierId }, (ctx, d) => deleteSupplier(ctx, d.id), "delete supplier");
}

// --- Orders and receiving ------------------------------------------------------------

export async function saveOrderAction(slug: string, input: unknown) {
  return run(slug, "purchases.order", orderSchema, input, saveOrder, "save order");
}
export async function confirmOrderAction(slug: string, orderId: string, revision: number) {
  return run(slug, "purchases.approve", idInput.extend({ revision: z.number().int() }), { id: orderId, revision }, (ctx, d, name) => confirmOrder(ctx, d.id, d.revision, name), "confirm order");
}
export async function cancelOrderAction(slug: string, input: unknown) {
  return run(slug, "purchases.approve", reasonSchema, input, (ctx, d) => cancelOrder(ctx, d.id, d.reason), "cancel order");
}
export async function receiveGoodsAction(slug: string, input: unknown) {
  return run(slug, "purchases.receive", receiveSchema, input, receiveGoods, "receive goods");
}
export async function directPurchaseAction(slug: string, input: unknown) {
  return run(slug, "purchases.finance", directSchema, input, directPurchase, "direct purchase");
}
export async function reverseReceiptAction(slug: string, input: unknown) {
  return run(slug, "purchases.finance", reasonSchema, input, (ctx, d, name) => reverseReceipt(ctx, d.id, d.reason, d.requestKey, name), "reverse receipt");
}

// --- Invoices, payments, returns ---------------------------------------------------

export async function createInvoiceAction(slug: string, input: unknown) {
  return run(slug, "purchases.finance", invoiceSchema, input, createInvoice, "create invoice");
}
export async function cancelInvoiceAction(slug: string, input: unknown) {
  return run(slug, "purchases.finance", reasonSchema, input, (ctx, d, name) => cancelInvoice(ctx, d.id, d.reason, d.requestKey, name), "cancel invoice");
}
export async function recordPaymentAction(slug: string, input: unknown) {
  return run(slug, "purchases.finance", paymentSchema, input, recordPayment, "record payment");
}
export async function voidPaymentAction(slug: string, input: unknown) {
  return run(slug, "purchases.finance", reasonSchema, input, (ctx, d, name) => voidPayment(ctx, d.id, d.reason, d.requestKey, name), "void payment");
}
export async function applyCreditAction(slug: string, input: unknown) {
  return run(slug, "purchases.finance", applyCreditSchema, input, applyCredit, "apply credit");
}
export async function adjustBalanceAction(slug: string, input: unknown) {
  return run(slug, "purchases.finance", adjustmentEntrySchema, input, adjustBalance, "adjust balance");
}
export async function createReturnAction(slug: string, input: unknown) {
  return run(slug, "purchases.finance", returnSchema, input, createReturn, "create return");
}
export async function recordRefundAction(slug: string, input: unknown) {
  return run(slug, "purchases.finance", refundSchema, input, recordRefund, "record refund");
}
export async function reverseReturnAction(slug: string, input: unknown) {
  return run(slug, "purchases.finance", reasonSchema, input, (ctx, d, name) => reverseReturn(ctx, d.id, d.reason, d.requestKey, name), "reverse return");
}

// --- Item search -----------------------------------------------------------------------

export async function searchPurchaseItemsAction(slug: string, q: string, branchId: string): Promise<{ ok: boolean; results: PickProduct[] }> {
  try {
    await connectDB();
    const auth = await authorize(slug, "purchases.order");
    if (!auth.ok || typeof q !== "string" || typeof branchId !== "string") return { ok: false, results: [] };
    return { ok: true, results: await searchItems(auth.ctx, q, branchId) };
  } catch (error) {
    console.error("[purchase action] search", error);
    return { ok: false, results: [] };
  }
}
