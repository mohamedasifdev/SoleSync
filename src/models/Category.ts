import "server-only";
import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

/**
 * A shop's own product categories. A category with a parentId is a
 * subcategory of it (one level deep). Categories in use are archived, never
 * deleted, so old products keep their category.
 */
const categorySchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    parentId: { type: Schema.Types.ObjectId, ref: "Category", default: null },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    /** normalizeKey(name): uniqueness is case-insensitive. */
    key: { type: String, required: true },
    status: { type: String, enum: ["active", "archived"], default: "active" },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true },
);

categorySchema.index({ shopId: 1, parentId: 1, key: 1 }, { unique: true });

export type CategoryDoc = InferSchemaType<typeof categorySchema> & { _id: mongoose.Types.ObjectId };

export const Category: Model<CategoryDoc> =
  (mongoose.models.Category as Model<CategoryDoc> | undefined) ?? mongoose.model<CategoryDoc>("Category", categorySchema);
