import "server-only";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { audit } from "@/lib/rbac/audit";
import { Customer } from "@/models/Customer";
import { Shop } from "@/models/Shop";
import { oid, refuse, type Refusal } from "./common";
import type { BillingSettings } from "./constants";
import { ensureSalesIndexes } from "./posting";
import type { CustomerInput } from "./validation";

export type SaveResult = { ok: true; id: string; message: string } | (Refusal & { id?: string });
const isDuplicate = (e: unknown) => (e as { code?: number })?.code === 11000;
const taken = async (ctx: WorkspaceContext, mobile: string): Promise<SaveResult> => {
  const c = await Customer.findOne({ shopId: ctx.shop.id, mobile }).select("name").lean();
  return { ...refuse(`${c?.name ?? "A customer"} already uses this mobile number.`, { field: "mobile" }), id: c ? String(c._id) : undefined };
};

const record = (ctx: WorkspaceContext, id: string, name: string, change: string) => audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "customer.changed", targetType: "customer", targetId: id, targetLabel: name, details: { change } });

/** The mobile number is unique per shop, which is what stops duplicates. */
export async function createCustomer(ctx: WorkspaceContext, input: CustomerInput): Promise<SaveResult> {
  await ensureSalesIndexes();
  try {
    const c = await Customer.create({ ...input, nameKey: input.name.toLowerCase(), shopId: ctx.shop.id, createdBy: oid(ctx.userId) });
    await record(ctx, String(c._id), input.name, "added");
    return { ok: true, id: String(c._id), message: `${input.name} added.` };
  } catch (error) {
    if (isDuplicate(error)) return taken(ctx, input.mobile);
    throw error;
  }
}

export async function updateCustomer(ctx: WorkspaceContext, id: string, input: CustomerInput): Promise<SaveResult> {
  await ensureSalesIndexes();
  try {
    const r = await Customer.updateOne({ _id: oid(id), shopId: ctx.shop.id }, { ...input, nameKey: input.name.toLowerCase() });
    if (!r.matchedCount) return refuse("This customer was not found.");
  } catch (error) {
    if (isDuplicate(error)) return taken(ctx, input.mobile);
    throw error;
  }
  await record(ctx, id, input.name, "edited");
  return { ok: true, id, message: "Changes saved. Past bills keep the details they were made with." };
}

export async function saveBillingSettings(ctx: WorkspaceContext, input: BillingSettings): Promise<SaveResult> {
  await Shop.updateOne({ _id: ctx.shop.id }, { billing: input });
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "billing.settings_changed", targetType: "shop", targetId: String(ctx.shop.id), targetLabel: ctx.shop.displayName, details: { ...input } });
  return { ok: true, id: String(ctx.shop.id), message: "Billing settings saved. They apply to the next bill." };
}
