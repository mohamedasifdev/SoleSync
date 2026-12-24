import "server-only";
import mongoose, { Schema, type Model, type Types } from "mongoose";
import { MOVEMENT_TYPES, type MovementType } from "@/lib/inventory/constants";

/**
 * Append-only stock history. Each record is one change to one variant at
 * one branch, with the quantity before and after it. Records are written by
 * the stock engine only and are never updated or deleted: the hooks below
 * refuse it, so a correction is always a new movement.
 */
const movementSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    branchId: { type: Schema.Types.ObjectId, ref: "Branch", required: true },
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    variantId: { type: Schema.Types.ObjectId, ref: "ProductVariant", required: true },
    /** The StockOperation this movement belongs to, and its line in it. */
    operationId: { type: Schema.Types.ObjectId, ref: "StockOperation", required: true },
    line: { type: Number, required: true },
    type: { type: String, enum: Object.keys(MOVEMENT_TYPES), required: true },
    quantityBefore: { type: Number, required: true },
    quantityChange: { type: Number, required: true },
    quantityAfter: { type: Number, required: true },
    reason: { type: String, default: "" },
    /** A transfer number, import file, supplier invoice or bill number. */
    reference: { type: String, default: "" },
    performedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    /** Names as they were at the time, so history reads correctly after renames. */
    snapshot: {
      productName: String,
      articleNumber: String,
      sku: String,
      size: String,
      colour: String,
      branchName: String,
      performedByName: String,
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

movementSchema.index({ operationId: 1, line: 1 }, { unique: true });
movementSchema.index({ shopId: 1, createdAt: -1 });
movementSchema.index({ shopId: 1, branchId: 1, createdAt: -1 });
movementSchema.index({ shopId: 1, productId: 1, createdAt: -1 });
movementSchema.index({ shopId: 1, variantId: 1, createdAt: -1 });
movementSchema.index({ shopId: 1, type: 1, createdAt: -1 });
movementSchema.index({ shopId: 1, performedBy: 1, createdAt: -1 });

movementSchema.pre(/^(update|findOneAnd|replace|delete)/, function refuse() {
  throw new Error("Stock movements are append-only and cannot be changed or deleted.");
});

export type StockMovementDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  branchId: Types.ObjectId;
  productId: Types.ObjectId;
  variantId: Types.ObjectId;
  operationId: Types.ObjectId;
  line: number;
  type: MovementType;
  quantityBefore: number;
  quantityChange: number;
  quantityAfter: number;
  reason: string;
  reference: string;
  performedBy: Types.ObjectId;
  snapshot: { productName: string; articleNumber: string; sku: string; size: string; colour: string; branchName: string; performedByName: string };
  createdAt: Date;
};

export const StockMovement: Model<StockMovementDoc> =
  (mongoose.models.StockMovement as Model<StockMovementDoc> | undefined) ?? mongoose.model<StockMovementDoc>("StockMovement", movementSchema);
