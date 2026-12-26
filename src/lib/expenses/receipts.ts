import "server-only";
import { Types } from "mongoose";
import { cloudinaryConfigured, deletePrivateFile, describeCloudinaryError, privateFile, uploadPrivateFile } from "@/lib/cloudinary";
import { checkImage } from "@/lib/shop/logo";
import { oid } from "@/lib/purchases/common";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { Expense } from "@/models/Expense";
import { MAX_RECEIPTS, RECEIPT_MAX_BYTES } from "./constants";
import { expenseScope, mayEdit } from "./expenses";

/**
 * Receipts of expenses. The files are uploaded as private ("authenticated")
 * Cloudinary files: they have no public address, and are read only by this
 * server for a member who may see the expense.
 */

type Done = { ok: true; message: string } | { ok: false; message: string };
const find = (ctx: WorkspaceContext, id: string) => (Types.ObjectId.isValid(id) ? Expense.findOne({ ...expenseScope(ctx), $and: [{ _id: oid(id) }] }).lean() : Promise.resolve(null));

/** The file's own bytes decide what it is, not its name. */
async function check(file: unknown): Promise<{ ok: true; bytes: Buffer; format: "png" | "jpg" | "webp" | "pdf" } | { ok: false; message: string }> {
  if (file instanceof File && file.size > RECEIPT_MAX_BYTES) return { ok: false, message: "Receipts must be 2.5 MB or smaller." };
  if (file instanceof File && file.size > 0) {
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") return { ok: true, bytes, format: "pdf" };
  }
  const image = await checkImage(file, RECEIPT_MAX_BYTES);
  return image.ok ? { ok: true, bytes: image.bytes, format: image.type === "jpeg" ? "jpg" : image.type } : { ok: false, message: "Use a photo (PNG, JPG or WebP) or a PDF." };
}

export async function addReceipt(ctx: WorkspaceContext, expenseId: string, file: unknown, name: string): Promise<Done> {
  const e = await find(ctx, expenseId);
  if (!e || !mayEdit(ctx, e)) return { ok: false, message: "You cannot add a receipt to this expense." };
  if (e.receipts.length >= MAX_RECEIPTS) return { ok: false, message: `An expense can hold ${MAX_RECEIPTS} receipts.` };
  const c = await check(file);
  if (!c.ok) return c;
  if (!cloudinaryConfigured()) return { ok: false, message: "File upload is not set up on this server yet." };
  let publicId: string;
  try {
    publicId = await uploadPrivateFile(c.bytes, `shops/${ctx.shop.id}/expenses`);
  } catch (error) {
    console.error(`[expenses] receipt upload failed: ${describeCloudinaryError(error).log}`);
    return { ok: false, message: "The receipt could not be uploaded. The expense is saved; try adding the receipt again." };
  }
  const label = (file as File).name.replace(/[^\w .()-]/g, "").trim().slice(0, 80) || `Receipt.${c.format}`;
  const saved = await Expense.updateOne(
    { _id: e._id, shopId: ctx.shop.id, status: { $ne: "cancelled" }, [`receipts.${MAX_RECEIPTS - 1}`]: { $exists: false } },
    {
      $push: {
        receipts: { id: new Types.ObjectId(), publicId, format: c.format, name: label, bytes: c.bytes.length, byName: name, at: new Date() },
        history: { at: new Date(), byId: oid(ctx.userId), byName: name, action: "Receipt added", note: label },
      },
    },
  );
  if (!saved.modifiedCount) {
    await deletePrivateFile(publicId).catch((x) => console.error(`[expenses] cleanup failed: ${describeCloudinaryError(x).log}`));
    return { ok: false, message: "The receipt could not be added. Open the expense again and retry." };
  }
  return { ok: true, message: "The receipt is added." };
}

export async function removeReceipt(ctx: WorkspaceContext, expenseId: string, receiptId: string, name: string): Promise<Done> {
  const e = await find(ctx, expenseId);
  const r = e?.receipts.find((x) => String(x.id) === receiptId);
  if (!e || !r || !mayEdit(ctx, e)) return { ok: false, message: "This receipt cannot be removed." };
  await Expense.updateOne({ _id: e._id, shopId: ctx.shop.id }, { $pull: { receipts: { id: r.id } }, $push: { history: { at: new Date(), byId: oid(ctx.userId), byName: name, action: "Receipt removed", note: r.name } } });
  await deletePrivateFile(r.publicId).catch((x) => console.error(`[expenses] receipt delete failed: ${describeCloudinaryError(x).log}`));
  return { ok: true, message: "The receipt is removed." };
}

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", pdf: "application/pdf" };

/** The file itself, for a member who may see the expense; null when there is none or it cannot be read. */
export async function readReceipt(ctx: WorkspaceContext, expenseId: string, receiptId: string) {
  const e = await find(ctx, expenseId);
  const r = e?.receipts.find((x) => String(x.id) === receiptId);
  if (!r) return null;
  return { bytes: await privateFile(r.publicId, r.format), type: TYPES[r.format] ?? "application/octet-stream", name: r.name };
}
