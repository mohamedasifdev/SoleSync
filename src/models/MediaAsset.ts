import "server-only";
import mongoose, { Schema, type Model, type Types } from "mongoose";

/**
 * A product image stored in Cloudinary, owned by one shop. Products refer to
 * images through these records, so a shop can only attach, replace or
 * delete files it uploaded itself.
 *
 * status: pending (uploaded, not yet saved on a product); attached; or
 * deleting (removed from its product, Cloudinary deletion not confirmed
 * yet). Pending and deleting files are cleaned up later if left behind.
 */
const mediaAssetSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    kind: { type: String, enum: ["product-image"], default: "product-image" },
    publicId: { type: String, required: true, unique: true },
    url: { type: String, required: true },
    width: Number,
    height: Number,
    bytes: Number,
    format: String,
    status: { type: String, enum: ["pending", "attached", "deleting"], default: "pending" },
    productId: { type: Schema.Types.ObjectId, ref: "Product", default: null },
    uploadedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);

mediaAssetSchema.index({ shopId: 1, status: 1, createdAt: 1 });
mediaAssetSchema.index({ status: 1, updatedAt: 1 });

export type MediaAssetDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  kind: "product-image";
  publicId: string;
  url: string;
  width?: number;
  height?: number;
  bytes?: number;
  format?: string;
  status: "pending" | "attached" | "deleting";
  productId: Types.ObjectId | null;
  uploadedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export const MediaAsset: Model<MediaAssetDoc> =
  (mongoose.models.MediaAsset as Model<MediaAssetDoc> | undefined) ?? mongoose.model<MediaAssetDoc>("MediaAsset", mediaAssetSchema);
