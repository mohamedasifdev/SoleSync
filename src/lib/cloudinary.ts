import "server-only";
import { v2 as cloudinary, type UploadApiResponse } from "cloudinary";

/**
 * Cloudinary is configured from server-only environment variables. Nothing
 * here is sent to the client; uploads go through a server action.
 */
export function cloudinaryConfigured() {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET,
  );
}

let configured = false;
function client() {
  if (!cloudinaryConfigured()) throw new Error("Cloudinary is not configured. See .env.example.");
  if (!configured) {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET,
      secure: true,
    });
    configured = true;
  }
  return cloudinary;
}

const FOLDER = process.env.CLOUDINARY_FOLDER || "solesync";

/** Uploads a validated logo. Images are capped at 512 px and served as HTTPS URLs. */
export function uploadShopLogo(bytes: Buffer, ownerId: string): Promise<UploadApiResponse> {
  const c = client();
  return new Promise((resolve, reject) => {
    const stream = c.uploader.upload_stream(
      {
        folder: `${FOLDER}/shop-logos/${ownerId}`,
        resource_type: "image",
        allowed_formats: ["png", "jpg", "jpeg", "webp"],
        transformation: [{ width: 512, height: 512, crop: "limit" }],
        overwrite: false,
        unique_filename: true,
      },
      (error, result) => (error || !result ? reject(error ?? new Error("Upload failed")) : resolve(result)),
    );
    stream.end(bytes);
  });
}

export async function deleteAsset(publicId: string) {
  if (!cloudinaryConfigured()) return;
  await client().uploader.destroy(publicId, { resource_type: "image", invalidate: true });
}
