import "server-only";
import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

const branchSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true, index: true },
    name: { type: String, required: true },
    code: { type: String, required: true },
    isMain: { type: Boolean, default: false },
    /** Inactive branches are hidden from managers and staff. The main branch is always active. */
    status: { type: String, enum: ["active", "inactive"], default: "active" },
    phone: { type: String, default: "" },
    address: {
      street: String,
      city: String,
      district: String,
      state: String,
      country: String,
      pincode: String,
    },
  },
  { timestamps: true },
);

// One main branch per shop, and unique branch codes within a shop.
branchSchema.index({ shopId: 1, isMain: 1 }, { unique: true, partialFilterExpression: { isMain: true } });
branchSchema.index({ shopId: 1, code: 1 }, { unique: true });

export type BranchDoc = InferSchemaType<typeof branchSchema> & { _id: mongoose.Types.ObjectId };

export const Branch: Model<BranchDoc> =
  (mongoose.models.Branch as Model<BranchDoc> | undefined) ?? mongoose.model<BranchDoc>("Branch", branchSchema);
