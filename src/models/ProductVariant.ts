import "server-only";
import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

/**
 * The sellable unit: one size in one colour of a product. Billing, returns,
 * purchases and barcode scanning all work on variants.
 *
 * Identifiers:
 * - sku: readable internal code (B3-1001-BLK-7), unique per shop;
 * - itemCode: a per-shop running number, kept for printed barcodes later;
 * - barcode: the manufacturer's barcode, optional, unique per shop when set.
 */
const variantSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    sku: { type: String, required: true },
    itemCode: { type: Number, required: true },
    size: { type: String, required: true },
    sizeKey: { type: String, required: true },
    colour: { type: String, required: true },
    colourKey: { type: String, required: true },
    colourHex: { type: String, default: "" },
    barcode: { type: String, default: "" },
    /** null: use the product's price. Integer paise. */
    purchasePrice: { type: Number, default: null, min: 0 },
    sellingPrice: { type: Number, default: null, min: 0 },
    /** One of the product's images (its asset id), or null. */
    imageAssetId: { type: Schema.Types.ObjectId, default: null },
    status: { type: String, enum: ["active", "inactive"], default: "active" },
  },
  { timestamps: true },
);

// No two variants of a product with the same size and colour, and no SKU,
// item code or barcode collisions inside a shop.
variantSchema.index({ productId: 1, sizeKey: 1, colourKey: 1 }, { unique: true });
variantSchema.index({ shopId: 1, sku: 1 }, { unique: true });
variantSchema.index({ shopId: 1, itemCode: 1 }, { unique: true });
variantSchema.index({ shopId: 1, barcode: 1 }, { unique: true, partialFilterExpression: { barcode: { $type: "string", $gt: "" } } });
variantSchema.index({ shopId: 1, status: 1 });

export type VariantDoc = InferSchemaType<typeof variantSchema> & { _id: mongoose.Types.ObjectId };

export const ProductVariant: Model<VariantDoc> =
  (mongoose.models.ProductVariant as Model<VariantDoc> | undefined) ?? mongoose.model<VariantDoc>("ProductVariant", variantSchema);
