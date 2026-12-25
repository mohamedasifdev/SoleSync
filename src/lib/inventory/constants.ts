/**
 * Products and inventory: fixed option lists, labels and money helpers.
 * Pure data and pure functions, shared by forms, CSV import and server
 * validation. Nothing here decides access; that happens on the server.
 */

export const GENDERS = [
  { value: "men", label: "Men" },
  { value: "women", label: "Women" },
  { value: "kids", label: "Kids" },
  { value: "unisex", label: "Unisex" },
] as const;
export type Gender = (typeof GENDERS)[number]["value"];

export const PRODUCT_STATUSES = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "archived", label: "Archived" },
] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number]["value"];

/** GST slabs a footwear shop may need. Rates are whole percentages. */
export const GST_RATES = [0, 5, 12, 18, 28] as const;
export type GstRate = (typeof GST_RATES)[number];

export const SIZE_SYSTEMS = [
  { value: "uk", label: "UK", preset: ["3", "4", "5", "6", "7", "8", "9", "10", "11", "12"] },
  { value: "eu", label: "EU", preset: ["36", "37", "38", "39", "40", "41", "42", "43", "44", "45", "46"] },
  { value: "us", label: "US", preset: ["4", "5", "6", "7", "8", "9", "10", "11", "12", "13"] },
  { value: "kids", label: "Kids (UK)", preset: ["5C", "6C", "7C", "8C", "9C", "10C", "11C", "12C", "13C", "1", "2", "3", "4", "5"] },
  { value: "custom", label: "Custom", preset: [] },
  { value: "free", label: "Free size", preset: ["Free size"] },
] as const;
export type SizeSystem = (typeof SIZE_SYSTEMS)[number]["value"];

export const sizeSystemLabel = (v: string) => SIZE_SYSTEMS.find((s) => s.value === v)?.label ?? v;

/** Common shoe colours, offered as quick picks. Any custom name and swatch is allowed. */
export const COLOUR_PRESETS = [
  { name: "Black", hex: "#111111" },
  { name: "White", hex: "#f5f5f2" },
  { name: "Brown", hex: "#6b4226" },
  { name: "Tan", hex: "#c08a55" },
  { name: "Beige", hex: "#dccbb0" },
  { name: "Grey", hex: "#8a8f8c" },
  { name: "Navy", hex: "#1d2a4d" },
  { name: "Blue", hex: "#2f6fd1" },
  { name: "Red", hex: "#c0322b" },
  { name: "Maroon", hex: "#6b1f2a" },
  { name: "Green", hex: "#2f7d4f" },
  { name: "Pink", hex: "#e48ab0" },
  { name: "Gold", hex: "#c9a34a" },
  { name: "Silver", hex: "#bfc3c6" },
] as const;

export const DEFAULT_CATEGORIES = [
  "Casual Shoes",
  "Formal Shoes",
  "Sports Shoes",
  "Sneakers",
  "Sandals",
  "Slippers",
  "Flip-Flops",
  "Boots",
  "School Shoes",
  "Other",
] as const;

/**
 * Every way stock can change. The later modules (purchases, billing,
 * returns, SoleScan) add their own types to the same history; the manual
 * types are the ones a person picks in the stock dialog.
 */
export const MOVEMENT_TYPES = {
  opening: { label: "Opening stock", direction: "in" },
  stock_in: { label: "Stock in", direction: "in" },
  stock_out: { label: "Stock out", direction: "out" },
  correction: { label: "Stock count correction", direction: "set" },
  damaged: { label: "Damaged", direction: "out" },
  missing: { label: "Missing", direction: "out" },
  transfer_out: { label: "Transfer out", direction: "out" },
  transfer_in: { label: "Transfer in", direction: "in" },
  purchase: { label: "Purchase received", direction: "in" },
  purchase_return: { label: "Returned to supplier", direction: "out" },
  purchase_reversal: { label: "Receipt reversed", direction: "out" },
  purchase_return_reversal: { label: "Supplier return reversed", direction: "in" },
  // Reserved for later phases; nothing creates these yet.
  sale: { label: "Sale", direction: "out" },
  return: { label: "Customer return", direction: "in" },
} as const;
export type MovementType = keyof typeof MOVEMENT_TYPES;

/** Types a person can choose when adjusting stock by hand. */
export const MANUAL_MOVEMENT_TYPES = ["stock_in", "stock_out", "correction", "damaged", "missing", "opening"] as const;
export type ManualMovementType = (typeof MANUAL_MOVEMENT_TYPES)[number];

/** Types that exist today and can be filtered on. */
export const ACTIVE_MOVEMENT_TYPES = ["opening", "stock_in", "stock_out", "correction", "damaged", "missing", "transfer_out", "transfer_in", "purchase", "purchase_return", "purchase_reversal", "purchase_return_reversal"] as const;

export const movementLabel = (t: string) => (MOVEMENT_TYPES as Record<string, { label: string }>)[t]?.label ?? t;

export const DEFAULT_LOW_STOCK = 2;
export const MAX_QUANTITY = 100_000;

export const PRODUCT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const PRODUCT_IMAGE_ACCEPT = ["image/png", "image/jpeg", "image/webp"] as const;
export const MAX_PRODUCT_IMAGES = 8;

export const IMPORT_MAX_BYTES = 2 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 5000;

export const PAGE_SIZE = 24;

// ---------------------------------------------------------------------------
// Money: stored as integer paise, never as floating-point rupees.
// ---------------------------------------------------------------------------

/**
 * Parses a rupee amount typed by a person ("1,299.50", "₹ 999") into paise.
 * Done on the digits as text so 0.1 + 0.2 style errors cannot creep in.
 * Returns null for anything that is not a plain non-negative amount.
 */
export function rupeesToPaise(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  const text = String(input).replace(/[₹,\s]/g, "").replace(/^rs\.?/i, "");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** Paise to a plain amount for an input field: 129950 → "1299.50", 99900 → "999". */
export function paiseToInput(paise: number | null | undefined) {
  if (paise === null || paise === undefined) return "";
  const whole = Math.floor(paise / 100);
  const fraction = paise % 100;
  return fraction ? `${whole}.${String(fraction).padStart(2, "0")}` : String(whole);
}

const inrPaise = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inrRound = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

/** ₹1,299 for whole rupees, ₹1,299.50 when there are paise; whole rupees for large totals. */
export function formatPaise(paise: number | null | undefined, opts: { round?: boolean } = {}) {
  if (paise === null || paise === undefined) return "—";
  return (opts.round || paise % 100 === 0 ? inrRound : inrPaise).format(paise / 100);
}

export const countFormat = new Intl.NumberFormat("en-IN");

// ---------------------------------------------------------------------------
// Keys and identifiers
// ---------------------------------------------------------------------------

/** Case- and spacing-insensitive key for uniqueness checks ("B3 - 1001" = "b3-1001"). */
export const normalizeKey = (s: string) => s.trim().toUpperCase().replace(/\s+/g, " ");

/** Short code for a colour in a SKU: "Black" → "BLK", "Navy Blue" → "NAVBLU". */
const COLOUR_CODES: Record<string, string> = {
  BLACK: "BLK", WHITE: "WHT", BROWN: "BRN", GREY: "GRY", GRAY: "GRY", NAVY: "NVY", BLUE: "BLU", RED: "RED", GREEN: "GRN",
  PINK: "PNK", TAN: "TAN", BEIGE: "BGE", SILVER: "SLV", GOLD: "GLD", YELLOW: "YLW", ORANGE: "ORG", PURPLE: "PRP",
  MAROON: "MRN", OLIVE: "OLV", CREAM: "CRM", KHAKI: "KHK", CAMEL: "CML", WINE: "WIN", MULTI: "MLT",
};

export function colourCode(name: string) {
  const known = COLOUR_CODES[name.trim().toUpperCase()];
  if (known) return known;
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, "").split(/\s+/).filter(Boolean);
  if (words.length === 0) return "CLR";
  if (words.length === 1) {
    const w = words[0];
    const consonants = w[0] + w.slice(1).replace(/[AEIOU]/g, "");
    return (consonants.length >= 3 ? consonants : w).slice(0, 3);
  }
  return words.map((w) => w.slice(0, 3)).join("").slice(0, 6);
}

/** Size as it appears in a SKU: "7.5" → "7H", "Free size" → "FS", "10C" → "10C". */
export function sizeCode(size: string) {
  if (/^free/i.test(size)) return "FS";
  return size.toUpperCase().replace(/\.5$/, "H").replace(/[^A-Z0-9]/g, "");
}

/** Internal SKU: ARTICLE-COLOUR-SIZE, e.g. B3-1001-BLK-7. */
export function buildSku(articleNumber: string, colour: string, size: string) {
  const article = articleNumber.toUpperCase().replace(/[^A-Z0-9-]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "") || "ITEM";
  return [article, colourCode(colour), sizeCode(size)].join("-");
}

export type StockState = "out" | "low" | "ok";
export function stockState(quantity: number, threshold: number): StockState {
  if (quantity <= 0) return "out";
  if (quantity <= threshold) return "low";
  return "ok";
}

/** Sizes sort numerically where they are numbers, kids "C" sizes before the 1–5 run. */
export function compareSizes(a: string, b: string) {
  const rank = (s: string) => {
    const m = s.match(/^(\d+(?:\.\d+)?)(C)?$/i);
    if (!m) return [2, 0, s] as const;
    return [m[2] ? 0 : 1, Number(m[1]), s] as const;
  };
  const [ga, na, sa] = rank(a);
  const [gb, nb, sb] = rank(b);
  return ga - gb || na - nb || sa.localeCompare(sb);
}
