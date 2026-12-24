import "server-only";
import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

const imageSchema = new Schema(
  {
    /** The MediaAsset that owns the Cloudinary file (shop-scoped). */
    assetId: { type: Schema.Types.ObjectId, ref: "MediaAsset", required: true },
    publicId: { type: String, required: true },
    url: { type: String, required: true },
    width: Number,
    height: Number,
  },
  { _id: false },
);

const colourSchema = new Schema({ name: { type: String, required: true }, hex: { type: String, default: "" } }, { _id: false });

/**
 * A footwear style (one article number). What is sold and stocked is its
 * variants (size × colour, ProductVariant); stock per branch lives in
 * Inventory. Money is in integer paise.
 */
const productSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    articleNumber: { type: String, required: true, trim: true, maxlength: 40 },
    /** normalizeKey(articleNumber), unique per shop. */
    articleKey: { type: String, required: true },
    brandId: { type: Schema.Types.ObjectId, ref: "Brand", default: null },
    categoryId: { type: Schema.Types.ObjectId, ref: "Category", default: null },
    subcategoryId: { type: Schema.Types.ObjectId, ref: "Category", default: null },
    gender: { type: String, enum: ["men", "women", "kids", "unisex"], required: true },
    description: { type: String, default: "", maxlength: 2000 },
    material: { type: String, default: "", maxlength: 80 },
    images: { type: [imageSchema], default: [] },

    purchasePrice: { type: Number, required: true, min: 0 },
    mrp: { type: Number, required: true, min: 0 },
    sellingPrice: { type: Number, required: true, min: 0 },
    gstRate: { type: Number, enum: [0, 5, 12, 18, 28], required: true },
    hsnCode: { type: String, default: "" },

    sizeSystem: { type: String, enum: ["uk", "eu", "us", "kids", "custom", "free"], required: true },
    sizes: { type: [String], default: [] },
    colours: { type: [colourSchema], default: [] },
    /** Low-stock threshold given to new branch stock rows of this product. */
    lowStockThreshold: { type: Number, default: 2, min: 0 },

    status: { type: String, enum: ["active", "inactive", "archived"], default: "active" },
    /** Lower-cased name, article, brand and material, for search. */
    searchText: { type: String, default: "" },
    /** Set when the product came from a CSV import, so a retried import can find its own work. */
    importBatchId: { type: Schema.Types.ObjectId, ref: "ImportBatch", default: null },
    /** Set when the product was duplicated from another. */
    duplicatedFrom: { type: Schema.Types.ObjectId, ref: "Product", default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);

productSchema.index({ shopId: 1, articleKey: 1 }, { unique: true });
productSchema.index({ shopId: 1, status: 1, updatedAt: -1 });
productSchema.index({ shopId: 1, categoryId: 1 });
productSchema.index({ shopId: 1, brandId: 1 });

export type ProductDoc = InferSchemaType<typeof productSchema> & { _id: mongoose.Types.ObjectId; createdAt: Date; updatedAt: Date };

export const Product: Model<ProductDoc> =
  (mongoose.models.Product as Model<ProductDoc> | undefined) ?? mongoose.model<ProductDoc>("Product", productSchema);
