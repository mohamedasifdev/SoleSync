import "server-only";
import mongoose, { Schema, type Model, type Types } from "mongoose";

/**
 * One request to change stock (an adjustment, a transfer, an import, later
 * a bill). key is the caller's idempotency key: a repeated request with the
 * same key returns the first result instead of changing stock twice.
 *
 * status: pending while it is being applied; applied once its movements are
 * recorded; failed if it was refused (for example not enough stock), in
 * which case nothing it touched remains changed.
 */
const lineSchema = new Schema(
  {
    branchId: { type: Schema.Types.ObjectId, required: true },
    variantId: { type: Schema.Types.ObjectId, required: true },
    productId: { type: Schema.Types.ObjectId, required: true },
    type: { type: String, required: true },
    /** Signed change. For a count correction, the difference from `expect`. */
    delta: { type: Number, required: true },
    /** Count corrections: the quantity the person saw; the change is refused if stock moved since. */
    expect: { type: Number, default: null },
    /** An offline counter whose set-aside pairs this line may use, and whether it uses them before free pairs. */
    holder: { type: Schema.Types.ObjectId, default: undefined },
    holdFirst: { type: Boolean, default: undefined },
    snapshot: { type: Schema.Types.Mixed, default: {} },
  },
  { _id: false },
);

const operationSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    key: { type: String, required: true },
    kind: { type: String, enum: ["adjustment", "transfer", "import", "opening", "purchase", "sale"], required: true },
    status: { type: String, enum: ["pending", "applied", "failed"], default: "pending" },
    lines: { type: [lineSchema], default: [] },
    reason: { type: String, default: "" },
    reference: { type: String, default: "" },
    performedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    performedByName: { type: String, default: "" },
    failure: { type: String, default: "" },
    appliedAt: { type: Date, default: null },
    /** Lease while a request is applying it, so an interrupted operation is resumed by one request at a time. */
    lockedUntil: { type: Date, default: null },
  },
  { timestamps: true },
);

operationSchema.index({ shopId: 1, key: 1 }, { unique: true });
operationSchema.index({ status: 1, updatedAt: 1 });

export type StockOperationDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  key: string;
  kind: "adjustment" | "transfer" | "import" | "opening" | "purchase" | "sale";
  status: "pending" | "applied" | "failed";
  lines: {
    branchId: Types.ObjectId;
    variantId: Types.ObjectId;
    productId: Types.ObjectId;
    type: string;
    delta: number;
    expect: number | null;
    holder?: Types.ObjectId | null;
    holdFirst?: boolean;
    snapshot: Record<string, string>;
  }[];
  reason: string;
  reference: string;
  performedBy: Types.ObjectId;
  performedByName: string;
  failure: string;
  appliedAt: Date | null;
  lockedUntil: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export const StockOperation: Model<StockOperationDoc> =
  (mongoose.models.StockOperation as Model<StockOperationDoc> | undefined) ?? mongoose.model<StockOperationDoc>("StockOperation", operationSchema);
