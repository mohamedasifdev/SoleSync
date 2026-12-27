import "server-only";
import mongoose, { Schema, type Model, type Types } from "mongoose";
import type { OfflineSale, ReviewReason } from "@/lib/offline/shared";

/**
 * Offline billing on the server (docs/offline.md).
 *
 * - OfflineDevice: one browser prepared by one person for one branch. Its id
 *   is a label, not a secret: access always comes from the signed-in member.
 * - OfflineOperation: a bill made offline, kept exactly as the counter sent it,
 *   with what became of it. The unique operation id is what makes sending it
 *   again harmless. The bill itself is an ordinary Sale.
 */

export type OfflineDeviceDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  branchId: Types.ObjectId;
  userId: Types.ObjectId;
  userName: string;
  /** Random, made in the browser and kept in its storage. */
  installationId: string;
  number: number;
  name: string;
  /** closed: the person removed it themselves, and may prepare it again. */
  status: "pending" | "active" | "revoked" | "closed";
  grantId: string;
  grantExpiresAt: Date | null;
  /** After this its set-aside pairs go back to general stock. */
  holdsUntil: Date | null;
  lastSeenAt: Date | null;
  lastSyncAt: Date | null;
  lastSequence: number;
  /** Raised by every stock refresh and release, so a release that arrives late is ignored. */
  allocSeq: number;
  lockToken: string;
  lockedUntil: Date | null;
  statusAt: Date;
  statusBy: string;
  createdAt: Date;
};

const deviceSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, required: true },
    branchId: { type: Schema.Types.ObjectId, required: true },
    userId: { type: Schema.Types.ObjectId, required: true },
    userName: { type: String, default: "" },
    installationId: { type: String, required: true },
    number: { type: Number, required: true },
    name: { type: String, required: true },
    status: { type: String, enum: ["pending", "active", "revoked", "closed"], required: true },
    grantId: { type: String, default: "" },
    grantExpiresAt: { type: Date, default: null },
    holdsUntil: { type: Date, default: null },
    lastSeenAt: { type: Date, default: null },
    lastSyncAt: { type: Date, default: null },
    lastSequence: { type: Number, default: 0 },
    allocSeq: { type: Number, default: 0 },
    lockToken: { type: String, default: "" },
    lockedUntil: { type: Date, default: null },
    statusAt: { type: Date, default: () => new Date() },
    statusBy: { type: String, default: "" },
  },
  { timestamps: true },
);
deviceSchema.index({ shopId: 1, number: 1 }, { unique: true });
deviceSchema.index({ shopId: 1, userId: 1, branchId: 1, installationId: 1 }, { unique: true });
deviceSchema.index({ shopId: 1, branchId: 1, status: 1 });

export type OfflineEvent = { at: Date; by: string; what: string; note: string };
export type OfflineOperationDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  operationId: string;
  reference: string;
  type: "sale";
  deviceId: Types.ObjectId;
  branchId: Types.ObjectId;
  userId: Types.ObjectId;
  cashierName: string;
  /** Never changed after it was received. */
  payload: OfflineSale;
  contentHash: string;
  totalPaise: number;
  pairs: number;
  soldAt: Date;
  /** received: taken in, not decided. review: waits for a person. closed: decided not to record it as a sale. */
  status: "received" | "synced" | "review" | "closed";
  reasons: ReviewReason[];
  message: string;
  /** Facts worth knowing that did not stop the bill, such as a price that changed since. */
  remarks: string[];
  saleId: Types.ObjectId | null;
  saleNumber: string;
  history: OfflineEvent[];
  submittedBy: Types.ObjectId;
  syncedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

const operationSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, required: true },
    operationId: { type: String, required: true },
    reference: { type: String, required: true },
    type: { type: String, enum: ["sale"], default: "sale" },
    deviceId: { type: Schema.Types.ObjectId, required: true },
    branchId: { type: Schema.Types.ObjectId, required: true },
    userId: { type: Schema.Types.ObjectId, required: true },
    cashierName: { type: String, default: "" },
    payload: { type: Schema.Types.Mixed, required: true, immutable: true },
    contentHash: { type: String, required: true, immutable: true },
    totalPaise: { type: Number, required: true, immutable: true },
    pairs: { type: Number, required: true, immutable: true },
    soldAt: { type: Date, required: true, immutable: true },
    status: { type: String, enum: ["received", "synced", "review", "closed"], default: "received" },
    reasons: { type: [String], default: [] },
    message: { type: String, default: "" },
    remarks: { type: [String], default: [] },
    saleId: { type: Schema.Types.ObjectId, default: null },
    saleNumber: { type: String, default: "" },
    history: { type: [{ _id: false, at: Date, by: String, what: String, note: String }], default: [] },
    submittedBy: { type: Schema.Types.ObjectId, required: true },
    syncedAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false },
);
operationSchema.index({ shopId: 1, operationId: 1 }, { unique: true });
operationSchema.index({ shopId: 1, reference: 1 });
operationSchema.index({ shopId: 1, status: 1, createdAt: -1 });
operationSchema.index({ shopId: 1, deviceId: 1, status: 1 });
// A bill that a customer paid for is never deleted, whatever was decided about it.
operationSchema.pre(/^(delete|findOneAndDelete|findOneAndReplace|replaceOne)/, () => {
  throw new Error("Offline bills are permanent records and cannot be deleted.");
});

const model = <T,>(name: string, schema: Schema) => (mongoose.models[name] as Model<T> | undefined) ?? (mongoose.model(name, schema) as unknown as Model<T>);
export const OfflineDevice = model<OfflineDeviceDoc>("OfflineDevice", deviceSchema);
export const OfflineOperation = model<OfflineOperationDoc>("OfflineOperation", operationSchema);

let ready: Promise<unknown> | null = null;
/** The unique indexes are what make repeats harmless, so they exist before the first write. */
export function ensureOfflineIndexes() {
  ready ??= Promise.all([OfflineDevice.init(), OfflineOperation.init()]).catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}
