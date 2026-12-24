import "server-only";
import { randomBytes } from "node:crypto";

/** "Sri Murugan Footwear!" -> "sri-murugan-footwear". Falls back to "shop" for non-Latin names. */
export function slugify(name: string) {
  const base = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return base.length >= 3 ? base : `shop${base ? `-${base}` : ""}`;
}

const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // no 0/O/1/I

function code(length: number) {
  const bytes = randomBytes(length);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

/** Short random suffix for a slug collision: "sri-murugan-footwear-7k3q". */
export const slugSuffix = () => code(4).toLowerCase();

/** Public shop id, e.g. "SS-7K3QX2". */
export const newShopCode = () => `SS-${code(6)}`;
