import "server-only";
import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

/**
 * Every code that identifies a product in a shop: one row per code. A code
 * belongs to exactly one size and colour, or to a whole product when the maker
 * prints the same barcode on all sizes (then a person chooses the size).
 *
 * - internal: SoleSync's own barcode, one per variant, given once. When a
 *   variant is deleted the row stays as "retired" so the number, which may
 *   still be on a box somewhere, never means another shoe.
 * - manufacturer: the maker's barcodes. A variant can have several.
 *
 * The unique index on the canonical key is what makes a scan unambiguous.
 */
const barcodeSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    /** As printed, leading zeros included. */
    code: { type: String, required: true },
    /** canonicalKey(code, format): UPC-A, UPC-E and EAN-13 spellings of one number share it. */
    key: { type: String, required: true },
    kind: { type: String, enum: ["internal", "manufacturer"], required: true },
    format: { type: String, enum: ["ean13", "ean8", "upca", "upce", "code128", "code39"], required: true },
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    /** null: the code is on every size of the product. */
    variantId: { type: Schema.Types.ObjectId, ref: "ProductVariant", default: null },
    status: { type: String, enum: ["active", "retired"], default: "active" },
    source: { type: String, enum: ["auto", "backfill", "manual", "scan", "import"], default: "auto" },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    createdByName: { type: String, default: "" },
  },
  { timestamps: true },
);

barcodeSchema.index({ shopId: 1, key: 1 }, { unique: true });
barcodeSchema.index({ shopId: 1, variantId: 1 });
barcodeSchema.index({ shopId: 1, productId: 1 });
barcodeSchema.index({ shopId: 1, kind: 1, status: 1, createdAt: -1 });

export type BarcodeDoc = InferSchemaType<typeof barcodeSchema> & { _id: mongoose.Types.ObjectId };

export const Barcode: Model<BarcodeDoc> = (mongoose.models.Barcode as Model<BarcodeDoc> | undefined) ?? mongoose.model<BarcodeDoc>("Barcode", barcodeSchema);
