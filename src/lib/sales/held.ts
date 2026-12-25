import "server-only";
import { Types } from "mongoose";
import { actingBranch } from "@/lib/purchases/common";
import { audit } from "@/lib/rbac/audit";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { HeldBill, type HeldApproval } from "@/models/Sales";
import { cartFingerprint, checkAuthority, findHeld, heldAlreadyBilled, percentText, resolveCart } from "./billing";
import { billingSetup, customerSnapshot, discountLimitBp, mayChangePrice, oid, refuse, type Refusal } from "./common";
import { MAX_HELD_BILLS } from "./constants";
import { ensureSalesIndexes } from "./posting";
import type { HoldInput } from "./validation";

/**
 * Held bills: a cart put aside. Holding one reserves nothing: no stock moves
 * and no money is recorded. Prices, stock and permissions are checked again
 * when it is resumed and again when it is billed.
 *
 * A held bill is also how a cashier asks for a discount above their limit: a
 * manager or owner approves that exact cart, and any change to it afterwards
 * needs a new approval.
 */
export type HoldResult = { ok: true; id: string; message: string } | Refusal;
const none: HeldApproval = { status: "none", discountBp: 0, byName: "", byUserId: null, at: null };

export async function holdBill(ctx: WorkspaceContext, input: HoldInput, actorName: string): Promise<HoldResult> {
  await ensureSalesIndexes();
  const branch = actingBranch(ctx, input.branchId);
  if (!branch) return refuse("You cannot hold a bill at this branch.");
  const shopId = ctx.shop.id;
  const repeat = await HeldBill.findOne({ shopId, requestKey: input.requestKey }).lean();
  if (repeat) return { ok: true, id: String(repeat._id), message: "Bill held." };

  const setup = await billingSetup(ctx);
  const resolved = await resolveCart(ctx, setup, branch.id, input.cart, { stock: false });
  if (!resolved.ok) return resolved;
  const existing = input.id ? await findHeld(ctx, input.id) : null;
  if (input.id && (!existing || existing.status !== "held")) return refuse("This held bill is no longer open.");
  if (!existing && (await HeldBill.countDocuments({ shopId, branchId: oid(branch.id), status: "held" })) >= MAX_HELD_BILLS) return refuse(`This branch already has ${MAX_HELD_BILLS} held bills. Bill or cancel some first.`);

  const authority = checkAuthority(ctx, setup, input.cart, resolved, existing);
  let approval: HeldApproval = none;
  if (authority.ok) {
    if (existing && existing.approval.status === "approved" && cartFingerprint(existing.cart) === cartFingerprint(input.cart)) approval = existing.approval;
    // A manager's own discount stays allowed when a cashier finishes the bill.
    else if (ctx.role !== "staff" && (resolved.discountBp > 0 || resolved.changedPrice)) approval = { status: "approved", discountBp: resolved.discountBp, byName: actorName, byUserId: oid(ctx.userId), at: new Date() };
  } else if (authority.code === "needs_approval" && input.requestApproval) approval = { status: "requested", discountBp: resolved.discountBp, byName: "", byUserId: null, at: new Date() };
  else return authority;

  const customer = input.cart.customerId ? await customerSnapshot(ctx, input.cart.customerId) : null;
  const fields = {
    label: input.label,
    cart: input.cart,
    summary: { pairs: resolved.totals.quantity, totalPaise: resolved.totals.totalPaise, items: resolved.items.map((i) => `${i.articleNumber} ${i.colour} ${i.size}`).join(", ").slice(0, 200), customerName: customer?.snapshot.name ?? "" },
    approval,
  };
  const message = approval.status === "requested" ? "Sent for approval. The bill is held until a manager or the owner decides." : "Bill held.";
  if (existing) {
    await HeldBill.updateOne({ _id: existing._id, shopId, status: "held" }, fields);
    return { ok: true, id: String(existing._id), message };
  }
  try {
    const doc = await HeldBill.create({ ...fields, shopId, branchId: oid(branch.id), requestKey: input.requestKey, createdBy: oid(ctx.userId), createdByName: actorName });
    return { ok: true, id: String(doc._id), message };
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const first = await HeldBill.findOne({ shopId, requestKey: input.requestKey }).lean();
    return first ? { ok: true, id: String(first._id), message } : refuse("The bill could not be held. Try again.");
  }
}

export async function cancelHeld(ctx: WorkspaceContext, id: string): Promise<HoldResult> {
  const held = await findHeld(ctx, id);
  if (!held || held.status !== "held") return refuse("This held bill is no longer open.");
  if (await heldAlreadyBilled(ctx.shop.id, id)) return refuse("This held bill has already been billed.");
  await HeldBill.updateOne({ _id: held._id, shopId: ctx.shop.id, status: "held" }, { status: "cancelled" });
  return { ok: true, id, message: "Held bill cancelled." };
}

/** Approve or decline a discount above the cashier's limit. Managers can approve up to their own limit; owners any. */
export async function decideHeld(ctx: WorkspaceContext, id: string, approve: boolean, actorName: string): Promise<HoldResult> {
  if (!can(ctx, "sales.all")) return refuse("You do not have permission to approve discounts.");
  const held = await findHeld(ctx, id);
  if (!held || held.status !== "held" || held.approval.status !== "requested") return refuse("This request is no longer waiting.");
  const setup = await billingSetup(ctx);
  let discountBp = held.approval.discountBp;
  if (approve) {
    const resolved = await resolveCart(ctx, setup, String(held.branchId), held.cart, { stock: false });
    if (!resolved.ok) return resolved;
    discountBp = resolved.discountBp;
    const limit = discountLimitBp(ctx, setup.settings);
    if (discountBp > limit) return refuse(`This needs a ${percentText(discountBp)} discount and you can approve up to ${percentText(limit)}. Ask the owner.`);
    if (resolved.changedPrice && !mayChangePrice(ctx, setup.settings)) return refuse("This bill has a changed price. Ask the owner to approve it.");
  }
  const res = await HeldBill.updateOne(
    { _id: held._id, shopId: ctx.shop.id, status: "held", "approval.status": "requested", updatedAt: held.updatedAt },
    { approval: { status: approve ? "approved" : "declined", discountBp, byName: actorName, byUserId: new Types.ObjectId(ctx.userId), at: new Date() } },
  );
  if (!res.modifiedCount) return refuse("This bill was changed just now. Look at it again.");
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "sale.recorded", targetType: "sale", targetId: id, targetLabel: `held bill of ${held.createdByName}`, details: { change: `${approve ? "approved" : "declined"} a ${percentText(discountBp)} discount on` } });
  return { ok: true, id, message: approve ? "Discount approved." : "Discount declined." };
}
