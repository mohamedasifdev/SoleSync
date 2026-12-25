import "server-only";

/**
 * The shop's logo for documents. Only this app's own Cloudinary account is
 * ever contacted, so a saved address can never point the server elsewhere.
 */

const HOST = "https://res.cloudinary.com/";
const MARKER = "/image/upload/";
const MAX_BYTES = 1_500_000;
const TIMEOUT_MS = 4_000;

/** A print-sized JPEG on white, which both browsers and the PDF writer read; null for any other address. */
export function documentLogoUrl(url: string | null | undefined): string | null {
  const cloud = process.env.CLOUDINARY_CLOUD_NAME;
  if (!url || !cloud || !url.startsWith(`${HOST}${cloud}${MARKER}`)) return null;
  const rest = url.slice(HOST.length + cloud.length + MARKER.length);
  if (!/^[\w\-./,%]+$/.test(rest) || rest.includes("..")) return null;
  return `${HOST}${cloud}${MARKER}c_limit,w_600,h_300,b_white,f_jpg,q_90/${rest}`;
}

const cache = new Map<string, Buffer>();

/** The picture itself, for PDFs. Any problem gives null: the bill is then made without it. */
export async function loadLogo(url: string | null): Promise<Buffer | null> {
  if (!url || !url.startsWith(HOST)) return null;
  const hit = cache.get(url);
  if (hit) return hit;
  try {
    const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    if (!res.ok || !res.headers.get("content-type")?.startsWith("image/jpeg") || Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) throw new Error(`status ${res.status}`);
    const image = Buffer.from(await res.arrayBuffer());
    if (image.length > MAX_BYTES || image[0] !== 0xff || image[1] !== 0xd8) throw new Error("not a usable JPEG");
    if (cache.size >= 50) cache.delete(cache.keys().next().value!);
    cache.set(url, image);
    return image;
  } catch (error) {
    console.warn("[receipts] logo not loaded:", (error as Error).name, (error as Error).message.slice(0, 80));
    return null;
  }
}
