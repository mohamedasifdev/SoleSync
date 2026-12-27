import "server-only";
import mongoose, { Schema, type Model, type Types } from "mongoose";

/**
 * Stock of one variant at one branch. quantity is only ever changed by the
 * stock engine (src/lib/inventory/engine.ts), together with a StockMovement;
 * there is no code path that sets it directly.
 *
 * journal holds the stock operations applied to this row whose movement
 * records are not written yet. It is what makes an operation safe to retry
 * on a database without transactions: a row that already carries an
 * operation's marker is never changed by it again. Entries are removed as
 * soon as the operation is recorded.
 *
 * offlineHolds are pairs only one offline counter may sell (docs/offline.md).
 * They are part of quantity, and never add up to more than it.
 */
const inventorySchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    branchId: { type: Schema.Types.ObjectId, ref: "Branch", required: true },
    variantId: { type: Schema.Types.ObjectId, ref: "ProductVariant", required: true },
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    quantity: { type: Number, required: true, default: 0, min: 0 },
    lowStockThreshold: { type: Number, required: true, default: 2, min: 0 },
    movementCount: { type: Number, default: 0 },
    lastMovementAt: { type: Date, default: null },
    journal: {
      type: [{ _id: false, m: String, before: Number, after: Number, h: Number }],
      default: [],
    },
    offlineHolds: { type: [{ _id: false, d: Schema.Types.ObjectId, n: Number }], default: undefined },
  },
  { timestamps: true },
);

inventorySchema.index({ branchId: 1, variantId: 1 }, { unique: true });
inventorySchema.index({ shopId: 1, productId: 1 });
inventorySchema.index({ shopId: 1, branchId: 1, quantity: 1 });
inventorySchema.index({ "journal.m": 1 }, { sparse: true });
inventorySchema.index({ "offlineHolds.d": 1 }, { sparse: true });
inventorySchema.index({ shopId: 1, branchId: 1, updatedAt: 1 });

export type OfflineHold = { d: Types.ObjectId; n: number };

/** Pairs that `holder` (or anyone, without one) may take: everything not set aside for another counter. */
export const availableTo = (row: { quantity: number; offlineHolds?: OfflineHold[] | null }, holder?: Types.ObjectId | string | null) =>
  Math.max(0, row.quantity - (row.offlineHolds ?? []).reduce((s, h) => (holder && String(h.d) === String(holder) ? s : s + h.n), 0));

export type InventoryDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  branchId: Types.ObjectId;
  variantId: Types.ObjectId;
  productId: Types.ObjectId;
  quantity: number;
  lowStockThreshold: number;
  movementCount: number;
  lastMovementAt: Date | null;
  /** h: pairs this change took from an offline counter's set-aside pairs. */
  journal: { m: string; before: number; after: number; h?: number }[];
  offlineHolds?: OfflineHold[];
  createdAt: Date;
  updatedAt: Date;
};

export const Inventory: Model<InventoryDoc> =
  (mongoose.models.Inventory as Model<InventoryDoc> | undefined) ?? mongoose.model<InventoryDoc>("Inventory", inventorySchema);
