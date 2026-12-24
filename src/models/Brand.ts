import "server-only";
import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

/** A shop's own brands (its house brand and the brands it stocks). */
const brandSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    key: { type: String, required: true },
    status: { type: String, enum: ["active", "archived"], default: "active" },
  },
  { timestamps: true },
);

brandSchema.index({ shopId: 1, key: 1 }, { unique: true });

export type BrandDoc = InferSchemaType<typeof brandSchema> & { _id: mongoose.Types.ObjectId };

export const Brand: Model<BrandDoc> = (mongoose.models.Brand as Model<BrandDoc> | undefined) ?? mongoose.model<BrandDoc>("Brand", brandSchema);
