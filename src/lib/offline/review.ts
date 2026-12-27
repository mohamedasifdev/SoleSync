import "server-only";
import { Types } from "mongoose";
import { audit } from "@/lib/rbac/audit";
import { branchScope, can, type WorkspaceContext } from "@/lib/rbac/context";
import { Inventory } from "@/models/Inventory";
import { OfflineDevice, OfflineOperation, type OfflineOperationDoc } from "@/models/Offline";
import { loadSellables } from "@/lib/sales/common";
import { settleBill } from "./sync";
import { REVIEW_REASONS, type ReviewReason } from "./shared";

/** Bills made offline that a person has to decide on. */

const plain = <T,>(v: unknown) => JSON.parse(JSON.stringify(v)) as T;

/** Owners decide everything; managers what their branch can settle on the spot. */
export const mayDecide = (ctx: WorkspaceContext, reasons: readonly ReviewReason[]) => can(ctx, "offline.review") && (ctx.role === "owner" || reasons.every((r) => REVIEW_REASONS[r]?.decide === "manager"));

export type ReviewLine = { label: string; sku: string; quantity: number; soldPaise: number; pricePaise: number; nowPaise: number | null; available: number | null };
export type ReviewRow = {
  id: string; reference: string; status: OfflineOperationDoc["status"]; reasons: ReviewReason[]; message: string; remarks: string[]; cashierName: string; deviceName: string; branchName: string; soldAt: string; createdAt: string; totalPaise: number; pairs: number;
  payments: { method: string; amountPaise: number; reference: string }[]; saleId: string | null; saleNumber: string; lines: ReviewLine[]; history: { at: string; by: string; what: string; note: string }[]; mayDecide: boolean; mayAccept: boolean;
};

export async function listOperations(ctx: WorkspaceContext, o: { status?: OfflineOperationDoc["status"]; q?: string; page?: number }) {
  // Cashiers see what became of their own bills; the rest see their branches.
  const where: Record<string, unknown> = { ...branchScope(ctx), ...(can(ctx, "offline.review") ? {} : { userId: new Types.ObjectId(ctx.userId) }) };
  // A bill whose posting was interrupted is still waiting for someone.
  if (o.status) where.status = o.status === "review" ? { $in: ["review", "received"] } : o.status;
  const q = o.q?.trim().slice(0, 40).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (q) where.$or = [{ reference: new RegExp(q, "i") }, { saleNumber: new RegExp(q, "i") }];
  const page = Math.max(1, Math.floor(Number(o.page) || 1));
  const [total, docs] = await Promise.all([OfflineOperation.countDocuments(where), OfflineOperation.find(where).sort({ createdAt: -1 }).skip((page - 1) * 20).limit(20).lean() as Promise<OfflineOperationDoc[]>]);
  const devices = await OfflineDevice.find({ shopId: ctx.shop.id, _id: { $in: docs.map((d) => d.deviceId) } }).select("name").lean();
  const rows = await Promise.all(
    docs.map(async (d): Promise<ReviewRow> => {
      const open = d.status === "review" || d.status === "received";
      const now = open ? await loadSellables(ctx, String(d.branchId), d.payload.lines.map((l) => l.item.variantId), d.deviceId) : null;
      return {
        id: String(d._id), reference: d.reference, status: d.status, reasons: d.reasons, message: d.message, remarks: d.remarks, cashierName: d.cashierName, deviceName: devices.find((x) => String(x._id) === String(d.deviceId))?.name ?? "", branchName: ctx.branches.find((b) => b.id === String(d.branchId))?.name ?? "",
        soldAt: d.soldAt.toISOString(), createdAt: d.createdAt.toISOString(), totalPaise: d.totalPaise, pairs: d.pairs, payments: d.payload.payments.map((p) => ({ method: p.method, amountPaise: p.amountPaise, reference: p.reference })), saleId: d.saleId ? String(d.saleId) : null, saleNumber: d.saleNumber,
        lines: d.payload.lines.map((l) => {
          const n = now?.get(l.item.variantId);
          return { label: `${l.item.productName}, ${l.item.colour}, size ${l.item.size}`, sku: l.item.sku, quantity: l.quantity, soldPaise: l.unitPricePaise ?? l.item.pricePaise, pricePaise: l.item.pricePaise, nowPaise: n?.pricePaise ?? null, available: now ? (n?.available ?? 0) : null };
        }),
        history: plain(d.history), mayDecide: open && mayDecide(ctx, d.reasons), mayAccept: open && d.reasons.length > 0 && d.reasons.every((r) => REVIEW_REASONS[r]?.accept),
      };
    }),
  );
  return { total, page, pages: Math.max(1, Math.ceil(total / 20)), rows };
}

export type Decision = "retry" | "accept" | "close";
export async function decide(ctx: WorkspaceContext, id: string, decision: Decision, note: string, by: string): Promise<{ ok: boolean; message: string }> {
  const op = (await OfflineOperation.findOne({ ...branchScope(ctx), _id: id }).lean()) as OfflineOperationDoc | null;
  if (!op) return { ok: false, message: "This bill was not found." };
  if (op.status === "synced") return { ok: false, message: `This bill is already recorded as ${op.saleNumber}.` };
  if (op.status === "closed") return { ok: false, message: "This bill was already closed." };
  if (!mayDecide(ctx, op.reasons)) return { ok: false, message: "Only the owner can decide this bill." };
  const log = (change: string) => audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "offline.bill_reviewed", targetType: "sale", targetId: String(op._id), targetLabel: op.reference, details: { change, note, reasons: op.reasons } });

  if (decision === "close") {
    if (ctx.role !== "owner") return { ok: false, message: "Only the owner can close a bill without recording it." };
    if (note.trim().length < 5) return { ok: false, message: "Say why this bill is not being recorded." };
    const closed = await OfflineOperation.updateOne({ _id: op._id, $or: [{ status: "review" }, { status: "received", updatedAt: { $lt: new Date(Date.now() - 120_000) } }] }, { $set: { status: "closed", message: `Closed by ${by}: ${note.trim()}` }, $push: { history: { at: new Date(), by, what: "closed", note: note.trim() } } });
    if (!closed.modifiedCount) return { ok: false, message: "This bill has just changed. Refresh to see it." };
    await log("closed without recording offline bill");
    return { ok: true, message: `${op.reference} is closed. The record is kept, and no sale was made.` };
  }
  const accept = decision === "accept";
  if (accept && !op.reasons.every((r) => REVIEW_REASONS[r].accept)) return { ok: false, message: "This bill cannot be accepted as it is." };
  if (accept && note.trim().length < 3) return { ok: false, message: "Add a short note saying why you accept it." };
  // Trying again after a stock correction keeps anything the person may settle themselves; other reasons still stop it.
  const past = op.reasons.filter((r) => r === "other_user" || r === "access_revoked");
  const result = await settleBill(ctx, op, { by, extra: past, accept });
  if (accept) await OfflineOperation.updateOne({ _id: op._id }, { $push: { history: { at: new Date(), by, what: "note", note: note.trim() } } });
  if (result.status === "synced") {
    await log(accept ? "accepted offline bill" : "recorded offline bill after review");
    return { ok: true, message: `${op.reference} is recorded as ${result.number}.` };
  }
  return { ok: false, message: "message" in result ? result.message : "This bill still needs review." };
}

export const waitingReviews = (ctx: WorkspaceContext) => (can(ctx, "offline.review") ? OfflineOperation.countDocuments({ ...branchScope(ctx), status: "review" }) : Promise.resolve(0));

/** For the owner's page: how much stock is set aside now. */
export async function heldTotals(ctx: WorkspaceContext) {
  const [row] = await Inventory.aggregate<{ pairs: number }>([{ $match: { ...branchScope(ctx), "offlineHolds.0": { $exists: true } } }, { $group: { _id: null, pairs: { $sum: { $sum: "$offlineHolds.n" } } } }]);
  return row?.pairs ?? 0;
}
