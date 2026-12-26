import { cleanScan, codeProblem, detectFormat } from "@/lib/barcodes/codes";
import { z } from "zod";
import {
  GENDERS,
  GST_RATES,
  MANUAL_MOVEMENT_TYPES,
  MAX_PRODUCT_IMAGES,
  MAX_QUANTITY,
  SIZE_SYSTEMS,
  normalizeKey,
  rupeesToPaise,
} from "./constants";

/**
 * Input schemas for products, variants, catalog and stock. Used by the
 * server actions (the authority) and by the CSV importer. Money arrives as
 * text in rupees and leaves as integer paise.
 */

export const objectIdString = z.string().regex(/^[a-f0-9]{24}$/i, "Invalid id.");
/** A typed or scanned barcode, or "". Which item may have it is decided by the barcode registry. */
export const barcodeText = z
  .string()
  .transform(cleanScan)
  .superRefine((v, ctx) => {
    const problem = v ? codeProblem(v, detectFormat(v)) : null;
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  });
const optionalId = z.union([objectIdString, z.literal("")]).default("");

const text = (max: number, label: string) => z.string().trim().max(max, `${label} must be at most ${max} characters.`);

const money = (label: string, required = true) =>
  z
    .union([z.string(), z.number()])
    .transform((v, ctx) => {
      const raw = String(v ?? "").trim();
      if (!raw) {
        if (required) ctx.addIssue({ code: "custom", message: `Enter the ${label}.` });
        return null;
      }
      const paise = rupeesToPaise(raw);
      if (paise === null) {
        ctx.addIssue({ code: "custom", message: `Enter the ${label} in rupees, like 1299 or 1299.50.` });
        return null;
      }
      return paise;
    });

export const colourInput = z.object({
  name: z.string().trim().min(1, "Name the colour.").max(30, "Colour names can be up to 30 characters."),
  hex: z
    .string()
    .trim()
    .regex(/^(#[0-9a-fA-F]{6})?$/, "Use a colour like #1a2b3c.")
    .default(""),
});

export const sizeInput = z.string().trim().min(1).max(12, "Sizes can be up to 12 characters.").regex(/^[\p{L}\p{N} ./-]+$/u, "Sizes can use letters, numbers, spaces, dots and dashes.");

export const productSchema = z
  .object({
    name: text(120, "Product name").min(2, "Enter the product name."),
    articleNumber: text(40, "Article number")
      .min(1, "Enter the article number.")
      .regex(/^[A-Za-z0-9][A-Za-z0-9 ./_-]*$/, "Use letters, numbers, spaces and . / _ - only."),
    brandId: optionalId,
    categoryId: optionalId,
    subcategoryId: optionalId,
    gender: z.enum(GENDERS.map((g) => g.value) as [string, ...string[]], { message: "Choose who it is for." }),
    description: text(2000, "Description").default(""),
    material: text(80, "Material").default(""),
    purchasePrice: money("purchase price"),
    mrp: money("MRP"),
    sellingPrice: money("selling price"),
    gstRate: z.coerce.number().refine((n) => (GST_RATES as readonly number[]).includes(n), "Choose a GST rate."),
    hsnCode: z
      .string()
      .trim()
      .regex(/^(\d{4}|\d{6}|\d{8})?$/, "HSN codes have 4, 6 or 8 digits.")
      .default(""),
    sizeSystem: z.enum(SIZE_SYSTEMS.map((s) => s.value) as [string, ...string[]], { message: "Choose a size system." }),
    sizes: z.array(sizeInput).min(1, "Choose at least one size.").max(40, "Up to 40 sizes per product."),
    colours: z.array(colourInput).min(1, "Add at least one colour.").max(20, "Up to 20 colours per product."),
    lowStockThreshold: z.coerce.number().int("Use a whole number.").min(0, "Use 0 or more.").max(1000, "Use 1000 or less.").default(2),
    status: z.enum(["active", "inactive"]).default("active"),
    /** Manufacturer barcodes by size and colour; sizes left out keep what they have. */
    barcodes: z.array(z.object({ size: z.string().trim(), colour: z.string().trim(), code: barcodeText })).max(800).default([]),
    images: z.array(objectIdString).max(MAX_PRODUCT_IMAGES, `Up to ${MAX_PRODUCT_IMAGES} images per product.`).default([]),
  })
  .superRefine((p, ctx) => {
    if (p.mrp !== null && p.sellingPrice !== null && p.sellingPrice > p.mrp) {
      ctx.addIssue({ code: "custom", path: ["sellingPrice"], message: "The selling price cannot be more than the MRP." });
    }
    if (p.subcategoryId && !p.categoryId) ctx.addIssue({ code: "custom", path: ["subcategoryId"], message: "Choose a category first." });
    const sizeKeys = p.sizes.map(normalizeKey);
    if (new Set(sizeKeys).size !== sizeKeys.length) ctx.addIssue({ code: "custom", path: ["sizes"], message: "Each size can be added once." });
    const colourKeys = p.colours.map((c) => normalizeKey(c.name));
    if (new Set(colourKeys).size !== colourKeys.length) ctx.addIssue({ code: "custom", path: ["colours"], message: "Each colour can be added once." });
    if (p.sizeSystem === "free" && p.sizes.length !== 1) ctx.addIssue({ code: "custom", path: ["sizes"], message: "A free-size product has a single size." });
  });

export type ProductInput = z.output<typeof productSchema>;

/** Opening stock entered with a new product: one branch, quantities by size and colour. */
export const openingStockSchema = z
  .object({
    branchId: objectIdString,
    cells: z
      .array(z.object({ size: z.string(), colour: z.string(), quantity: z.coerce.number().int().min(0).max(MAX_QUANTITY) }))
      .max(800),
  })
  .nullable()
  .default(null);

export const variantUpdateSchema = z
  .object({
    barcode: barcodeText.default(""),
    purchasePrice: money("purchase price", false),
    sellingPrice: money("selling price", false),
    imageAssetId: optionalId,
    status: z.enum(["active", "inactive"]),
  });

export type VariantUpdateInput = z.output<typeof variantUpdateSchema>;

export const nameSchema = z.object({ name: text(60, "Name").min(1, "Enter a name.") });

export const idempotencyKey = z.string().regex(/^[A-Za-z0-9-]{16,64}$/, "Missing request reference. Refresh and try again.");

export const adjustmentSchema = z.object({
  requestKey: idempotencyKey,
  productId: objectIdString,
  branchId: objectIdString,
  type: z.enum(MANUAL_MOVEMENT_TYPES),
  reason: text(200, "Reason").min(3, "Give a reason for this change."),
  reference: text(60, "Reference").default(""),
  cells: z
    .array(
      z.object({
        variantId: objectIdString,
        /** Pairs to add or remove; for a count correction, the counted quantity. */
        quantity: z.coerce.number().int("Use whole numbers.").min(0, "Use 0 or more.").max(MAX_QUANTITY),
        /** Count corrections: the quantity shown when counting started. */
        expected: z.coerce.number().int().min(0).nullable().default(null),
      }),
    )
    .min(1, "Enter at least one quantity.")
    .max(800),
});

export type AdjustmentInput = z.output<typeof adjustmentSchema>;

/** Scanned stock changes. Count corrections go through a stock count instead. */
export const scanAdjustmentSchema = z.object({
  requestKey: idempotencyKey,
  branchId: objectIdString,
  type: z.enum(["stock_in", "stock_out", "damaged", "missing"]),
  reason: text(200, "Reason").min(3, "Give a reason for this change."),
  reference: text(60, "Reference").default(""),
  lines: z
    .array(z.object({ variantId: objectIdString, quantity: z.coerce.number().int("Use whole numbers.").min(1, "Use 1 or more.").max(MAX_QUANTITY) }))
    .min(1, "Scan at least one item.")
    .max(500, "Up to 500 different sizes at once."),
});
export type ScanAdjustmentInput = z.output<typeof scanAdjustmentSchema>;

export const thresholdSchema = z.object({
  productId: objectIdString,
  branchId: objectIdString,
  cells: z.array(z.object({ variantId: objectIdString, threshold: z.coerce.number().int().min(0).max(1000) })).min(1).max(800),
});

export const transferSchema = z
  .object({
    requestKey: idempotencyKey,
    fromBranchId: objectIdString,
    toBranchId: objectIdString,
    note: text(200, "Note").default(""),
    lines: z
      .array(z.object({ variantId: objectIdString, quantity: z.coerce.number().int("Use whole numbers.").min(1, "Use 1 or more.").max(MAX_QUANTITY) }))
      .min(1, "Add at least one item to transfer.")
      .max(500),
  })
  .refine((t) => t.fromBranchId !== t.toBranchId, { path: ["toBranchId"], message: "Choose a different branch to send to." })
  .refine((t) => new Set(t.lines.map((l) => l.variantId)).size === t.lines.length, { path: ["lines"], message: "Each item can be listed once." });

export type TransferInput = z.output<typeof transferSchema>;
