import "server-only";
import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

/**
 * A physical count of one branch. Counting changes nothing: stock moves only
 * when the count is approved, through the stock engine.
 */
const countSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    number: { type: String, required: true },
    requestKey: { type: String, required: true },
    branchId: { type: Schema.Types.ObjectId, ref: "Branch", required: true },
    branchName: { type: String, default: "" },
    scope: { kind: { type: String, enum: ["all", "category", "brand"], default: "all" }, id: { type: Schema.Types.ObjectId, default: null }, label: { type: String, default: "All products" } },
    status: { type: String, enum: ["draft", "in_progress", "submitted", "approved", "cancelled"], default: "draft" },
    note: { type: String, default: "" },
    /** How sizes nobody counted were treated when the count was submitted. */
    uncounted: { type: String, enum: ["", "skip", "zero"], default: "" },
    /** Raised at each submit; part of the stock operation's key, so each submission is applied at most once. */
    submission: { type: Number, default: 0 },
    /** Taken by whoever is submitting or approving, so two people cannot do it at once. */
    lockToken: { type: String, default: "" },
    lockedUntil: { type: Date, default: null },
    totals: { counted: { type: Number, default: 0 }, system: { type: Number, default: 0 }, missing: { type: Number, default: 0 }, excess: { type: Number, default: 0 }, sizes: { type: Number, default: 0 }, differences: { type: Number, default: 0 } },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    createdByName: { type: String, default: "" },
    submittedByName: { type: String, default: "" },
    submittedAt: { type: Date, default: null },
    approvedByName: { type: String, default: "" },
    approvedAt: { type: Date, default: null },
    reason: { type: String, default: "" },
    history: { type: [{ _id: false, at: Date, byName: String, action: String, note: { type: String, default: "" } }], default: [] },
  },
  { timestamps: true },
);
countSchema.index({ shopId: 1, number: 1 }, { unique: true });
countSchema.index({ shopId: 1, requestKey: 1 }, { unique: true });
countSchema.index({ shopId: 1, branchId: 1, createdAt: -1 });

export type StockCountDoc = InferSchemaType<typeof countSchema> & { _id: mongoose.Types.ObjectId };
export const StockCount: Model<StockCountDoc> = (mongoose.models.StockCount as Model<StockCountDoc> | undefined) ?? mongoose.model<StockCountDoc>("StockCount", countSchema);

/** One size and colour in a count: the pairs found, and what the system held when it was first counted. */
const itemSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    countId: { type: Schema.Types.ObjectId, ref: "StockCount", required: true },
    variantId: { type: Schema.Types.ObjectId, ref: "ProductVariant", required: true },
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    snapshot: { productName: { type: String, default: "" }, articleNumber: { type: String, default: "" }, sku: { type: String, default: "" }, size: { type: String, default: "" }, colour: { type: String, default: "" }, colourHex: { type: String, default: "" } },
    counted: { type: Number, required: true, min: 0 },
    systemQuantity: { type: Number, required: true },
    /** Inventory.movementCount at that moment: any later stock change makes the comparison stale. */
    movementCount: { type: Number, required: true },
    /** Recent scan ids, so a repeated request does not count a pair twice. */
    events: { type: [String], default: [] },
    updatedByName: { type: String, default: "" },
  },
  { timestamps: true },
);
itemSchema.index({ countId: 1, variantId: 1 }, { unique: true });

export type StockCountItemDoc = InferSchemaType<typeof itemSchema> & { _id: mongoose.Types.ObjectId };
export const StockCountItem: Model<StockCountItemDoc> = (mongoose.models.StockCountItem as Model<StockCountItemDoc> | undefined) ?? mongoose.model<StockCountItemDoc>("StockCountItem", itemSchema);
