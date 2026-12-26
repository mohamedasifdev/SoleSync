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
        timeout: 60_000,
      },
      (error, result) => (error || !result ? reject(error ?? new Error("Upload failed")) : resolve(result)),
    );
    stream.end(bytes);
  });
}

/**
 * Uploads a validated product image into the shop's own folder. Large photos
 * are scaled down to 1600 px on upload; delivery URLs add format and
 * quality optimisation (see productImageUrl).
 */
export function uploadProductImage(bytes: Buffer, shopId: string): Promise<UploadApiResponse> {
  const c = client();
  return new Promise((resolve, reject) => {
    const stream = c.uploader.upload_stream(
      {
        folder: `${FOLDER}/shops/${shopId}/products`,
        resource_type: "image",
        allowed_formats: ["png", "jpg", "jpeg", "webp"],
        transformation: [{ width: 1600, height: 1600, crop: "limit" }],
        overwrite: false,
        unique_filename: true,
        timeout: 60_000,
      },
      (error, result) => (error || !result ? reject(error ?? new Error("Upload failed")) : resolve(result)),
    );
    stream.end(bytes);
  });
}

/** The folder every product image of this shop must live in. */
export const productImageFolder = (shopId: string) => `${FOLDER}/shops/${shopId}/products/`;

export async function deleteAsset(publicId: string) {
  if (!cloudinaryConfigured()) return;
  await client().uploader.destroy(publicId, { resource_type: "image", invalidate: true });
}

export type CloudinaryFailure = "permission" | "auth" | "rejected" | "unavailable" | "unknown";

/**
 * Turns a Cloudinary SDK error into a category and a short, secret-free log
 * line. The SDK rejects with a plain object ({ message, http_code, name }),
 * which logs as "{}" through console.error, so it is read field by field.
 */
export function describeCloudinaryError(error: unknown): { kind: CloudinaryFailure; log: string } {
  const e = (error ?? {}) as { http_code?: unknown; message?: unknown; name?: unknown; error?: { message?: unknown; http_code?: unknown } };
  const code = Number(e.http_code ?? e.error?.http_code) || undefined;
  const raw = String(e.message ?? e.error?.message ?? (error instanceof Error ? error.message : "") ?? "");
  // Cloudinary prefixes some messages with an internal environment tag; drop it.
  const message = raw.replace(/^\[[^\]]*\]\s*/, "").slice(0, 200);
  const name = typeof e.name === "string" ? e.name : "";

  let kind: CloudinaryFailure = "unknown";
  if (code === 403 || /missing permissions|forbidden/i.test(message)) kind = "permission";
  else if (code === 401 || /invalid (api[_ ]key|signature)|unknown api key|must supply api_key/i.test(message)) kind = "auth";
  else if (code === 400 || code === 413 || code === 415) kind = "rejected";
  else if ((code && code >= 500) || code === 420 || code === 429 || /timeout|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up/i.test(`${name} ${message}`))
    kind = "unavailable";

  return { kind, log: `kind=${kind} http_code=${code ?? "none"}${name ? ` name=${name}` : ""} message=${JSON.stringify(message || "(none)")}` };
}

// --- Private files ----------------------------------------------------------------

/** Uploads a file that has no public address. Returns its id. */
export function uploadPrivateFile(bytes: Buffer, folder: string): Promise<string> {
  const c = client();
  return new Promise((resolve, reject) => {
    const stream = c.uploader.upload_stream(
      { folder: `${FOLDER}/${folder}`, resource_type: "image", type: "authenticated", allowed_formats: ["png", "jpg", "jpeg", "webp", "pdf"], overwrite: false, unique_filename: true, timeout: 60_000 },
      (error, result) => (error || !result ? reject(error ?? new Error("Upload failed")) : resolve(result.public_id)),
    );
    stream.end(bytes);
  });
}

/** Reads a private file with a signed request that works for a minute and never leaves the server. */
export async function privateFile(publicId: string, format: string): Promise<Buffer> {
  const url = client().utils.private_download_url(publicId, format, { resource_type: "image", type: "authenticated", expires_at: Math.floor(Date.now() / 1000) + 60 });
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Private file could not be read: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export async function deletePrivateFile(publicId: string) {
  if (!cloudinaryConfigured()) return;
  await client().uploader.destroy(publicId, { resource_type: "image", type: "authenticated", invalidate: true });
}
