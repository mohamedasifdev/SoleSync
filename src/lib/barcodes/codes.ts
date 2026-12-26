/**
 * What the characters under a barcode mean. Pure functions with no imports, so
 * the server, the browser, the tests and scripts/barcode-backfill.mjs all use
 * exactly these rules.
 *
 * Codes are text, never numbers: "0012345" and "12345" are different codes.
 */

export const BARCODE_FORMATS = [
  { value: "ean13", label: "EAN-13" },
  { value: "ean8", label: "EAN-8" },
  { value: "upca", label: "UPC-A" },
  { value: "upce", label: "UPC-E" },
  { value: "code128", label: "Code 128" },
  { value: "code39", label: "Code 39" },
] as const;
export type BarcodeFormat = (typeof BARCODE_FORMATS)[number]["value"];
export const isBarcodeFormat = (v: unknown): v is BarcodeFormat => BARCODE_FORMATS.some((f) => f.value === v);
export const formatLabel = (v: string) => BARCODE_FORMATS.find((f) => f.value === v)?.label ?? v;

/** Longest code accepted anywhere: longer input is not a product barcode. */
export const MAX_SCAN_LENGTH = 200;
export const MAX_CODE_LENGTH = 48;

/** The GS1 check digit of the digits before it (EAN-13, EAN-8, UPC-A). */
export function gtinCheckDigit(body: string) {
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return String((10 - (sum % 10)) % 10);
}
const gtinValid = (digits: string) => gtinCheckDigit(digits.slice(0, -1)) === digits.slice(-1);

/** The 12-digit UPC-A a UPC-E stands for, or null if it is not a valid UPC-E. */
export function expandUpcE(code: string): string | null {
  if (!/^[01]\d{7}$/.test(code)) return null;
  const [s, a, b, c, d, e, f, check] = code;
  const body =
    f <= "2" ? `${s}${a}${b}${f}0000${c}${d}${e}` : f === "3" ? `${s}${a}${b}${c}00000${d}${e}` : f === "4" ? `${s}${a}${b}${c}${d}00000${e}` : `${s}${a}${b}${c}${d}${e}0000${f}`;
  return gtinCheckDigit(body) === check ? body + check : null;
}

/** The most likely format of a typed code. A guess for the form; the person can change it. */
export function detectFormat(code: string): BarcodeFormat {
  if (/^\d{13}$/.test(code) && gtinValid(code)) return "ean13";
  if (/^\d{12}$/.test(code) && gtinValid(code)) return "upca";
  if (/^\d{8}$/.test(code) && gtinValid(code)) return "ean8";
  if (expandUpcE(code)) return "upce";
  return "code128";
}

const LENGTHS: Partial<Record<BarcodeFormat, number>> = { ean13: 13, ean8: 8, upca: 12, upce: 8 };

/** Why a code cannot be used in this format, or null if it can. */
export function codeProblem(code: string, format: BarcodeFormat): string | null {
  const digits = LENGTHS[format];
  if (digits) {
    if (!new RegExp(`^\\d{${digits}}$`).test(code)) return `${formatLabel(format)} has ${digits} digits.`;
    const ok = format === "upce" ? expandUpcE(code) !== null : gtinValid(code);
    return ok ? null : `The last digit does not match the others. Check the number, or choose Code 128 if it is not a real ${formatLabel(format)}.`;
  }
  if (code.length < 4 || code.length > MAX_CODE_LENGTH) return `Barcodes have 4 to ${MAX_CODE_LENGTH} characters.`;
  if (format === "code39") return /^[0-9A-Z\-. $/+%]+$/.test(code) ? null : "Code 39 holds capital letters, digits and - . $ / + % only.";
  return /^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(code) ? null : "Use plain letters, digits and symbols, without accents or line breaks.";
}

/**
 * A number typed with 12 or 13 digits is an UPC-A or EAN-13 unless someone says
 * otherwise, so a wrong last digit is a typing mistake to point out. A scanner
 * has checked the digit itself.
 */
export const typingProblem = (code: string) => 
  /^\d{12,13}$/.test(code) && !gtinValid(code) ? "The last digit does not match the others. Check the number. If the box really shows it, link it from the item's codes with the type Code 128." : null;

/**
 * The key a code is unique under. UPC-A and its EAN-13 form (a leading zero)
 * are the same number, and scanners report either; so is the UPC-E short form.
 * Everything else is its own key, exactly as printed.
 */
export function canonicalKey(code: string, format?: BarcodeFormat | null): string {
  if (format === "upce") {
    const full = expandUpcE(code);
    if (full) return `0${full}`;
  }
  if ((!format || format === "upca") && /^\d{12}$/.test(code) && gtinValid(code)) return `0${code}`;
  return code;
}

/** Keys to look a scanned code up under, best first. More than one only when the symbology is unknown. */
export function lookupKeys(code: string, format?: BarcodeFormat | null): string[] {
  const keys = [canonicalKey(code, format)];
  if (format !== "ean8") {
    const full = expandUpcE(code);
    if (full && !keys.includes(`0${full}`)) keys.push(`0${full}`);
  }
  return keys;
}

/** The ways a key may have been typed into the product's own barcode field before Phase 9. */
export function writtenForms(key: string): string[] {
  return /^0\d{12}$/.test(key) && gtinValid(key) ? [key, key.slice(1)] : [key];
}

/** Removes what scanners add around a code: control characters and outer spaces. */
export function cleanScan(raw: string) {
  return raw.replace(/[\u0000-\u001f\u007f]+/g, "").trim();
}

// --- Internal barcodes --------------------------------------------------------------

/** The first internal barcode of a shop is 100001. */
const INTERNAL_BASE = 100_000;

/**
 * The shop's own barcode for a size and colour. It comes from the item code,
 * which is given once and never reused, so it never changes and needs no
 * second counter. `attempt` > 0 gives the next candidate when a manufacturer's
 * barcode already uses that number.
 *
 * It identifies an item inside one shop. It is not a GS1 number and is only
 * printed as Code 128, so it cannot be taken for an EAN or UPC.
 */
export function internalBarcode(itemCode: number, attempt = 0) {
  return `${attempt || ""}${attempt ? String(INTERNAL_BASE + itemCode).padStart(9, "0") : INTERNAL_BASE + itemCode}`;
}

// --- Product QR ---------------------------------------------------------------------

/**
 * SSP1-<variant id>: a versioned reference and nothing else. It opens nothing
 * and tells a stranger nothing; only a signed-in member of the shop can look
 * it up. Capitals, digits and "-" keep the symbol small and survive any
 * keyboard layout of a USB scanner.
 */
export const PRODUCT_QR_PREFIX = "SSP1-";
export const productQr = (variantId: string) => `${PRODUCT_QR_PREFIX}${variantId.toUpperCase()}`;

export type QrMeaning = { kind: "product"; variantId: string } | { kind: "bill" } | { kind: "bad-product" } | { kind: "link" } | null;

export function readQr(text: string): QrMeaning {
  const m = /^SSP(\d+)-(.*)$/i.exec(text);
  if (m) return m[1] === "1" && /^[0-9a-f]{24}$/i.test(m[2]) ? { kind: "product", variantId: m[2].toLowerCase() } : { kind: "bad-product" };
  if (/^https?:\/\//i.test(text)) return /^https?:\/\/[^/]+\/r\//i.test(text) ? { kind: "bill" } : { kind: "link" };
  return null;
}
