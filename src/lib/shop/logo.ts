import "server-only";
import { LOGO_MAX_BYTES } from "./constants";

export type LogoCheck = { ok: true; bytes: Buffer; type: "png" | "jpeg" | "webp" } | { ok: false; error: string };

/**
 * Validates an uploaded logo on the server. The file's own bytes decide its
 * type (magic numbers), not the browser-supplied name or MIME type, so a
 * renamed file or an SVG/HTML payload is rejected.
 */
export async function checkLogo(file: unknown): Promise<LogoCheck> {
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose an image to upload." };
  if (file.size > LOGO_MAX_BYTES) return { ok: false, error: "The logo must be 2 MB or smaller." };

  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length > LOGO_MAX_BYTES) return { ok: false, error: "The logo must be 2 MB or smaller." };

  const is = (sig: number[], offset = 0) => sig.every((b, i) => bytes[offset + i] === b);
  if (is([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { ok: true, bytes, type: "png" };
  if (is([0xff, 0xd8, 0xff])) return { ok: true, bytes, type: "jpeg" };
  if (is([0x52, 0x49, 0x46, 0x46]) && is([0x57, 0x45, 0x42, 0x50], 8)) return { ok: true, bytes, type: "webp" };

  return { ok: false, error: "Use a PNG, JPG or WebP image." };
}

/** The same content check for product images, with their own size limit. */
export async function checkImage(file: unknown, maxBytes: number): Promise<LogoCheck> {
  const mb = Math.round(maxBytes / 1024 / 1024);
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose an image to upload." };
  if (file.size > maxBytes) return { ok: false, error: `Images must be ${mb} MB or smaller.` };
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length > maxBytes) return { ok: false, error: `Images must be ${mb} MB or smaller.` };
  const is = (sig: number[], offset = 0) => sig.every((b, i) => bytes[offset + i] === b);
  if (is([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { ok: true, bytes, type: "png" };
  if (is([0xff, 0xd8, 0xff])) return { ok: true, bytes, type: "jpeg" };
  if (is([0x52, 0x49, 0x46, 0x46]) && is([0x57, 0x45, 0x42, 0x50], 8)) return { ok: true, bytes, type: "webp" };
  return { ok: false, error: "Use a PNG, JPG or WebP image." };
}
