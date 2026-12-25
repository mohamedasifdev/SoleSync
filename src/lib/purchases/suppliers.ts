import "server-only";
import { Types } from "mongoose";
import { normalizeKey } from "@/lib/inventory/constants";
import { audit } from "@/lib/rbac/audit";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { GoodsReceipt, PurchaseInvoice, PurchaseOrder, SupplierLedgerEntry, SupplierPayment } from "@/models/Purchasing";
import { Supplier } from "@/models/Supplier";
import { findSupplier, oid, shopToday } from "./common";
import { ensurePurchaseIndexes, post, withSupplierLock, type PostResult } from "./posting";
import type { SupplierCreateInput, SupplierInput } from "./validation";

const isDuplicate = (e: unknown) => (e as { code?: number })?.code === 11000;
const NAME_TAKEN: PostResult = { ok: false, field: "name", message: "You already have a supplier with this name." };

const fields = (i: SupplierInput) => ({
  name: i.name,
  nameKey: normalizeKey(i.name),
  contactPerson: i.contactPerson,
  mobile: i.mobile,
  altMobile: i.altMobile,
  email: i.email,
  gstin: i.gstin,
  pan: i.pan,
  billingAddress: i.billingAddress,
  shippingAddress: i.shippingAddress,
  paymentTermDays: i.paymentTermDays,
  creditLimit: i.creditLimit,
  notes: i.notes,
  status: i.status,
});

const record = (ctx: WorkspaceContext, id: Types.ObjectId, name: string, change: string) =>
  audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "supplier.changed", targetType: "supplier", targetId: String(id), targetLabel: name, details: { change } });

export async function createSupplier(ctx: WorkspaceContext, input: SupplierCreateInput, actorName: string): Promise<PostResult> {
  await ensurePurchaseIndexes();
  const shopId = ctx.shop.id;
  let supplier = await Supplier.findOne({ shopId, requestKey: input.requestKey }).lean();
  if (!supplier) {
    try {
      const created = await Supplier.create({ ...fields(input), shopId, openingBalance: input.openingBalance, requestKey: input.requestKey, createdBy: oid(ctx.userId) });
      supplier = created.toObject();
      await record(ctx, created._id, input.name, "added");
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      supplier = await Supplier.findOne({ shopId, requestKey: input.requestKey }).lean();
      if (!supplier) return NAME_TAKEN;
    }
  }
  const message = `${supplier.name} added.`;
  if (supplier.openingBalance) {
    const s = supplier;
    const date = await shopToday(ctx);
    // Also runs when a retried request finds the supplier already there.
    const result = await post(ctx, { supplierId: s._id, type: "opening", requestKey: input.requestKey, actorName }, async () => ({
      type: "opening",
      label: s.name,
      result: { id: s._id, message },
      payload: { ledger: [{ date, type: "opening", amountPaise: s.openingBalance, refId: null, refNumber: "", note: s.openingBalance > 0 ? "Amount owed when added" : "Advance held when added" }] },
    }));
    if (!result.ok) return result;
  }
  return { ok: true, id: String(supplier._id), message };
}

export async function updateSupplier(ctx: WorkspaceContext, supplierId: string, input: SupplierInput): Promise<PostResult> {
  const supplier = await findSupplier(ctx, supplierId);
  if (!supplier) return { ok: false, message: "This supplier was not found." };
  try {
    await Supplier.updateOne({ _id: supplier._id, shopId: ctx.shop.id }, fields(input));
  } catch (error) {
    if (isDuplicate(error)) return NAME_TAKEN;
    throw error;
  }
  await record(ctx, supplier._id, input.name, "edited");
  return { ok: true, id: supplierId, message: "Changes saved." };
}

export async function setSupplierArchived(ctx: WorkspaceContext, supplierId: string, archived: boolean): Promise<PostResult> {
  const supplier = await findSupplier(ctx, supplierId);
  if (!supplier) return { ok: false, message: "This supplier was not found." };
  await Supplier.updateOne({ _id: supplier._id, shopId: ctx.shop.id }, { archivedAt: archived ? new Date() : null });
  await record(ctx, supplier._id, supplier.name, archived ? "archived" : "restored");
  return { ok: true, id: supplierId, message: archived ? `${supplier.name} archived. Its records are kept.` : `${supplier.name} restored.` };
}

/** Anything that must be kept: with any of it, a supplier can only be archived. */
export async function supplierHasHistory(ctx: WorkspaceContext, supplierId: Types.ObjectId) {
  const match = { shopId: ctx.shop.id, supplierId };
  const found = await Promise.all([PurchaseOrder.exists(match), GoodsReceipt.exists(match), PurchaseInvoice.exists(match), SupplierPayment.exists(match), SupplierLedgerEntry.exists(match)]);
  return found.some(Boolean);
}

export async function deleteSupplier(ctx: WorkspaceContext, supplierId: string): Promise<PostResult> {
  const supplier = await findSupplier(ctx, supplierId);
  if (!supplier) return { ok: false, message: "This supplier was not found." };
  return withSupplierLock(ctx.shop.id, supplier._id, async (): Promise<PostResult> => {
    if (await supplierHasHistory(ctx, supplier._id)) return { ok: false, message: "This supplier has purchase or payment history, so it cannot be deleted. Archive it instead." };
    await Supplier.deleteOne({ _id: supplier._id, shopId: ctx.shop.id });
    await record(ctx, supplier._id, supplier.name, "deleted");
    return { ok: true, id: supplierId, message: `${supplier.name} deleted.` };
  });
}

