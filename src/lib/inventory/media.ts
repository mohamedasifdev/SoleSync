import "server-only";
import { Types } from "mongoose";
import { cloudinaryConfigured, deleteAsset, describeCloudinaryError, productImageFolder, uploadProductImage } from "@/lib/cloudinary";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { checkImage } from "@/lib/shop/logo";
import { VisualEmbedding } from "@/models/Intelligence";
import { MediaAsset } from "@/models/MediaAsset";
import { PRODUCT_IMAGE_MAX_BYTES } from "./constants";

/**
 * Product images. Files go to the shop's own Cloudinary folder and are
 * tracked as MediaAsset records owned by the shop. A product can only use
 * assets of its own shop, and only the shop's own assets are ever deleted.
 */

export type UploadedImage = { id: string; url: string; width: number | null; height: number | null };

const UPLOAD_MESSAGES = {
  permission: "Image upload is not allowed by this server's image storage settings. Save the product without images for now.",
  auth: "Image upload is not set up correctly on this server. Save the product without images for now.",
  rejected: "This image could not be processed. Try a different PNG, JPG or WebP file.",
  unavailable: "The image service did not respond. Try again in a moment.",
  unknown: "The image could not be uploaded. Try again.",
} as const;

export async function storeProductImage(ctx: WorkspaceContext, file: unknown): Promise<{ ok: true; image: UploadedImage } | { ok: false; message: string }> {
  const check = await checkImage(file, PRODUCT_IMAGE_MAX_BYTES);
  if (!check.ok) return { ok: false, message: check.error };
  if (!cloudinaryConfigured()) return { ok: false, message: "Image upload is not set up on this server yet. Save the product without images for now." };

  let uploaded: Awaited<ReturnType<typeof uploadProductImage>>;
  try {
    uploaded = await uploadProductImage(check.bytes, String(ctx.shop.id));
  } catch (error) {
    const { kind, log } = describeCloudinaryError(error);
    console.error(`[products] image upload to Cloudinary failed: ${log}`);
    return { ok: false, message: UPLOAD_MESSAGES[kind] };
  }

  try {
    const asset = await MediaAsset.create({
      shopId: ctx.shop.id,
      publicId: uploaded.public_id,
      url: uploaded.secure_url,
      width: uploaded.width,
      height: uploaded.height,
      bytes: uploaded.bytes,
      format: uploaded.format,
      status: "pending",
      uploadedBy: new Types.ObjectId(ctx.userId),
    });
    void sweepOrphans(ctx.shop.id);
    return { ok: true, image: { id: String(asset._id), url: asset.url, width: asset.width ?? null, height: asset.height ?? null } };
  } catch (error) {
    // The file is in Cloudinary but not recorded: remove it so nothing is left behind.
    console.error("[products] could not record uploaded image; removing it", error);
    await deleteAsset(uploaded.public_id).catch((e) => console.error(`[products] cleanup failed: ${describeCloudinaryError(e).log}`));
    return { ok: false, message: "The image was uploaded but could not be saved. Try again." };
  }
}

export type ProductImage = { assetId: Types.ObjectId; publicId: string; url: string; width?: number; height?: number };

/**
 * Validates the images chosen for a product: every id must be an asset of
 * this shop that is either unattached or already attached to this product.
 */
export async function resolveImages(ctx: WorkspaceContext, ids: string[], productId: Types.ObjectId | null): Promise<{ ok: true; images: ProductImage[] } | { ok: false; message: string }> {
  if (ids.length === 0) return { ok: true, images: [] };
  const unique = [...new Set(ids)];
  const assets = await MediaAsset.find({
    _id: { $in: unique.map((id) => new Types.ObjectId(id)) },
    shopId: ctx.shop.id,
    $or: [{ status: "pending" as const }, ...(productId ? [{ status: "attached" as const, productId }] : [])],
  }).lean();
  if (assets.length !== unique.length) return { ok: false, message: "One of the images is no longer available. Remove it and upload it again." };
  const folder = productImageFolder(String(ctx.shop.id));
  const byId = new Map(assets.map((a) => [String(a._id), a]));
  const images: ProductImage[] = [];
  for (const id of unique) {
    const a = byId.get(id)!;
    if (!a.publicId.startsWith(folder)) return { ok: false, message: "One of the images is not available to this shop." };
    images.push({ assetId: a._id, publicId: a.publicId, url: a.url, width: a.width, height: a.height });
  }
  return { ok: true, images };
}

export async function markAttached(shopId: Types.ObjectId, productId: Types.ObjectId, assetIds: Types.ObjectId[]) {
  if (assetIds.length === 0) return;
  await MediaAsset.updateMany({ _id: { $in: assetIds }, shopId }, { $set: { status: "attached", productId } });
}

/** Deletes the shop's own assets from Cloudinary, then their records. Failures stay marked for a later retry. */
export async function releaseImages(shopId: Types.ObjectId, assetIds: Types.ObjectId[]) {
  if (assetIds.length === 0) return;
  await MediaAsset.updateMany({ _id: { $in: assetIds }, shopId }, { $set: { status: "deleting" } });
  // Picture search must not find a picture that is gone.
  await VisualEmbedding.deleteMany({ shopId, assetId: { $in: assetIds } });
  const assets = await MediaAsset.find({ _id: { $in: assetIds }, shopId, status: "deleting" }).lean();
  for (const a of assets) {
    try {
      await deleteAsset(a.publicId);
      await MediaAsset.deleteOne({ _id: a._id, shopId });
    } catch (error) {
      console.error(`[products] image delete failed, will retry later: ${describeCloudinaryError(error).log}`);
    }
  }
}

/** Removes an image that was uploaded in the form but never saved on a product. */
export async function discardPendingImage(ctx: WorkspaceContext, assetId: string) {
  const asset = await MediaAsset.findOne({ _id: new Types.ObjectId(assetId), shopId: ctx.shop.id, status: "pending" }).lean();
  if (!asset) return;
  await releaseImages(ctx.shop.id, [asset._id]);
}

/** Uploaded but never saved (form abandoned) for a day, or left mid-deletion: clean up a few at a time. */
async function sweepOrphans(shopId: Types.ObjectId) {
  try {
    const dayAgo = new Date(Date.now() - 24 * 60 * 60_000);
    const hourAgo = new Date(Date.now() - 60 * 60_000);
    const stale = await MediaAsset.find({
      shopId,
      $or: [
        { status: "pending", createdAt: { $lt: dayAgo } },
        { status: "deleting", updatedAt: { $lt: hourAgo } },
      ],
    })
      .select("_id")
      .limit(5)
      .lean();
    await releaseImages(
      shopId,
      stale.map((s) => s._id),
    );
  } catch (error) {
    console.error("[products] orphan sweep failed", error);
  }
}
