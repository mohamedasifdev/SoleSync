import "server-only";
import mongoose, { Schema, type Model, type Types } from "mongoose";

/**
 * Handing bills to customers. Kept apart from the bills themselves, which are
 * permanent records and are never touched by printing or sharing.
 *
 * - ReceiptLink: a customer's link to one bill or return. Only a hash of the
 *   token is stored. The link can be shown again (for a reprint) because the
 *   token is worked out from the nonce and a secret that is not in the
 *   database, so a copy of the database opens no receipts.
 * - ReceiptDelivery: what was done with a bill, by whom and when. Recipients
 *   are masked before they get here.
 */

export type ReceiptKind = "sale" | "return";

export type ReceiptLinkDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  branchId: Types.ObjectId;
  kind: ReceiptKind;
  docId: Types.ObjectId;
  number: string;
  tokenHash: string;
  nonce: string;
  /** At most one per document. */
  active: boolean;
  expiresAt: Date;
  endedAs: "" | "revoked" | "replaced" | "expired";
  endedAt: Date | null;
  endedByName: string;
  createdBy: Types.ObjectId;
  createdByName: string;
  createdAt: Date;
};

const ref = { type: Schema.Types.ObjectId, required: true } as const;
const str = { type: String, default: "" } as const;

const linkSchema = new Schema(
  {
    shopId: ref,
    branchId: ref,
    kind: { type: String, enum: ["sale", "return"], required: true },
    docId: ref,
    number: str,
    tokenHash: { type: String, required: true, unique: true },
    nonce: { type: String, required: true },
    active: { type: Boolean, default: true },
    expiresAt: { type: Date, required: true },
    endedAs: { type: String, enum: ["", "revoked", "replaced", "expired"], default: "" },
    endedAt: { type: Date, default: null },
    endedByName: str,
    createdBy: ref,
    createdByName: str,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
linkSchema.index({ shopId: 1, docId: 1 }, { unique: true, partialFilterExpression: { active: true } });
linkSchema.index({ shopId: 1, docId: 1, createdAt: -1 });

export const DELIVERY_STATUSES = ["print_opened", "pdf_created", "whatsapp_opened", "file_shared", "email_sending", "email_accepted", "email_printed", "email_failed", "link_created", "link_revoked", "link_replaced"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export type ReceiptDeliveryDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  branchId: Types.ObjectId;
  kind: ReceiptKind;
  docId: Types.ObjectId;
  number: string;
  method: "print" | "pdf" | "whatsapp" | "share" | "email" | "link";
  status: DeliveryStatus;
  /** Masked: ka***@gmail.com, ••••••3210. */
  recipient: string;
  /** Hash of the recipient, to recognise the same address again without keeping it. */
  recipientKey: string;
  /** Paper size, or why an email failed. Never an error message from a server. */
  detail: string;
  /** Emails only: one per press of Send, so a retry never sends a second. */
  requestKey?: string;
  userId: Types.ObjectId;
  userName: string;
  createdAt: Date;
  updatedAt: Date;
};

const deliverySchema = new Schema(
  {
    shopId: ref,
    branchId: ref,
    kind: { type: String, enum: ["sale", "return"], required: true },
    docId: ref,
    number: str,
    method: { type: String, enum: ["print", "pdf", "whatsapp", "share", "email", "link"], required: true },
    status: { type: String, enum: DELIVERY_STATUSES, required: true },
    recipient: str,
    recipientKey: str,
    detail: str,
    requestKey: { type: String },
    userId: ref,
    userName: str,
  },
  { timestamps: true },
);
deliverySchema.index({ shopId: 1, docId: 1, createdAt: -1 });
deliverySchema.index({ shopId: 1, requestKey: 1 }, { unique: true, partialFilterExpression: { requestKey: { $type: "string" } } });

function model<T>(name: string, schema: Schema): Model<T> {
  return (mongoose.models[name] as Model<T> | undefined) ?? (mongoose.model(name, schema) as unknown as Model<T>);
}
export const ReceiptLink = model<ReceiptLinkDoc>("ReceiptLink", linkSchema);
export const ReceiptDelivery = model<ReceiptDeliveryDoc>("ReceiptDelivery", deliverySchema);
