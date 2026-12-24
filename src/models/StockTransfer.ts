import "server-only";
import mongoose, { Schema, type Model, type Types } from "mongoose";

/**
 * A move of stock from one branch to another. The stock itself changes in
 * one StockOperation (transfer_out at the source and transfer_in at the
 * destination for every line), so a transfer is applied completely or not
 * at all.
 */
const transferSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    /** TR-0001, per shop. */
    number: { type: String, required: true },
    requestKey: { type: String, required: true },
    fromBranchId: { type: Schema.Types.ObjectId, ref: "Branch", required: true },
    toBranchId: { type: Schema.Types.ObjectId, ref: "Branch", required: true },
    lines: {
      type: [
        {
          _id: false,
          variantId: { type: Schema.Types.ObjectId, required: true },
          productId: { type: Schema.Types.ObjectId, required: true },
          quantity: { type: Number, required: true, min: 1 },
          productName: String,
          articleNumber: String,
          sku: String,
          size: String,
          colour: String,
        },
      ],
      default: [],
    },
    totalQuantity: { type: Number, required: true },
    note: { type: String, default: "" },
    status: { type: String, enum: ["pending", "completed", "failed"], default: "pending" },
    failure: { type: String, default: "" },
    operationKey: { type: String, required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    createdByName: { type: String, default: "" },
    snapshot: { fromBranchName: String, toBranchName: String },
  },
  { timestamps: true },
);

transferSchema.index({ shopId: 1, requestKey: 1 }, { unique: true });
transferSchema.index({ shopId: 1, number: 1 }, { unique: true });
transferSchema.index({ shopId: 1, createdAt: -1 });

export type StockTransferDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  number: string;
  requestKey: string;
  fromBranchId: Types.ObjectId;
  toBranchId: Types.ObjectId;
  lines: { variantId: Types.ObjectId; productId: Types.ObjectId; quantity: number; productName: string; articleNumber: string; sku: string; size: string; colour: string }[];
  totalQuantity: number;
  note: string;
  status: "pending" | "completed" | "failed";
  failure: string;
  operationKey: string;
  createdBy: Types.ObjectId;
  createdByName: string;
  snapshot: { fromBranchName: string; toBranchName: string };
  createdAt: Date;
  updatedAt: Date;
};

export const StockTransfer: Model<StockTransferDoc> =
  (mongoose.models.StockTransfer as Model<StockTransferDoc> | undefined) ?? mongoose.model<StockTransferDoc>("StockTransfer", transferSchema);
