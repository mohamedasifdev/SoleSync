import "server-only";
import { Types } from "mongoose";
import type { ReceiptDeliveryDoc } from "@/models/Receipts";
import { ReceiptDelivery } from "@/models/Receipts";
import type { Actor, DocRef } from "./links";

type Entry = Pick<ReceiptDeliveryDoc, "method" | "status"> & Partial<Pick<ReceiptDeliveryDoc, "recipient" | "recipientKey" | "detail" | "requestKey">>;

export const deliveryRow = (ref: DocRef, actor: Actor, entry: Entry) => ({ ...ref, ...entry, userId: new Types.ObjectId(actor.id), userName: actor.name });

/** Notes what was done. A problem here must never stand between a customer and their bill. */
export async function recordDelivery(ref: DocRef, actor: Actor, entry: Entry) {
  try {
    await ReceiptDelivery.create(deliveryRow(ref, actor, entry));
  } catch (error) {
    console.error("[receipts] history not written", entry.status, (error as Error).name);
  }
}

export type DeliveryView = { id: string; status: ReceiptDeliveryDoc["status"]; recipient: string; detail: string; userName: string; at: string };
export async function listDeliveries(shopId: Types.ObjectId, docId: string): Promise<DeliveryView[]> {
  const rows = await ReceiptDelivery.find({ shopId, docId: new Types.ObjectId(docId) }).sort({ createdAt: -1 }).limit(50).lean();
  return rows.map((r) => ({ id: String(r._id), status: r.status, recipient: r.recipient, detail: r.detail, userName: r.userName, at: r.createdAt.toISOString() }));
}
