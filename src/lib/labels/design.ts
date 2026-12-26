import { z } from "zod";

/** Label designs and sheets: options, limits and the designs SoleSync comes with. Pure data, safe on the client. Millimetres throughout. */

export const LABEL_TYPES = [
  { value: "barcode", label: "Barcode only", hint: "The barcode with a line or two of text" },
  { value: "qr", label: "QR only", hint: "A product QR code beside the text" },
  { value: "combined", label: "Barcode and QR", hint: "Both codes on one label" },
  { value: "info", label: "Product details", hint: "Name, size, colour and price with a barcode" },
  { value: "price", label: "Compact price", hint: "A large price for shelves and boxes" },
] as const;
export type LabelType = (typeof LABEL_TYPES)[number]["value"];

export const LABEL_FIELDS = [
  { value: "shopName", label: "Shop name" },
  { value: "logo", label: "Shop logo" },
  { value: "productName", label: "Product name" },
  { value: "article", label: "Article number" },
  { value: "brand", label: "Brand" },
  { value: "sku", label: "SKU" },
  { value: "size", label: "Size and size system" },
  { value: "colour", label: "Colour" },
  { value: "mrp", label: "MRP" },
  { value: "price", label: "Selling price" },
  { value: "barcode", label: "Barcode" },
  { value: "number", label: "Number under the barcode" },
  { value: "qr", label: "QR code" },
] as const;
export type LabelField = (typeof LABEL_FIELDS)[number]["value"];

export const LABEL_SIZES = [
  { width: 38, height: 25 },
  { width: 50, height: 25 },
  { width: 50, height: 30 },
  { width: 50, height: 40 },
  { width: 60, height: 40 },
] as const;

export const LABEL_LIMITS = {
  minWidth: 20,
  maxWidth: 200,
  minHeight: 10,
  maxHeight: 280,
  /** Labels in one job. */
  labels: 2000,
  /** Different sizes and colours in one job. */
  items: 500,
  templates: 30,
} as const;

const mm = (min: number, max: number) => z.coerce.number({ error: "Enter a number." }).min(min, `Use ${min} mm or more.`).max(max, `Use ${max} mm or less.`);

export const labelDesignSchema = z.object({
  type: z.enum(LABEL_TYPES.map((t) => t.value) as [LabelType, ...LabelType[]]),
  width: mm(LABEL_LIMITS.minWidth, LABEL_LIMITS.maxWidth),
  height: mm(LABEL_LIMITS.minHeight, LABEL_LIMITS.maxHeight),
  margin: mm(0.5, 15),
  /** Percent of the standard text size. */
  textSize: z.coerce.number().int().min(70).max(160),
  show: z.object(Object.fromEntries(LABEL_FIELDS.map((f) => [f.value, z.boolean()])) as Record<LabelField, z.ZodBoolean>),
  footer: z.string().trim().max(60, "Keep the footer under 60 characters.").default(""),
});
export type LabelDesign = z.output<typeof labelDesignSchema>;

export const labelSheetSchema = z.object({
  /** thermal: a roll printer, one label per page. a4: ready-cut sticker sheets. */
  paper: z.enum(["thermal", "a4"]),
  /** Thermal printer resolution; bars are drawn in whole printer dots so they stay sharp. */
  dpi: z.coerce.number().refine((n) => n === 203 || n === 300, "Choose 203 or 300 dpi.").default(203),
  columns: z.coerce.number().int().min(1).max(10),
  rows: z.coerce.number().int().min(1).max(40),
  gapX: mm(0, 50),
  gapY: mm(0, 50),
  marginLeft: mm(0, 100),
  marginTop: mm(0, 100),
});
export type LabelSheet = z.output<typeof labelSheetSchema>;

export const A4 = { width: 210, height: 297 } as const;
/** Rounding slack, in mm, so 3 × 70 mm counts as fitting 210 mm. */
const SLACK = 0.05;

/** Why these labels do not fit the page, or null. */
export function sheetProblem(d: Pick<LabelDesign, "width" | "height">, s: LabelSheet): string | null {
  if (s.paper !== "a4") return null;
  const width = s.marginLeft + s.columns * d.width + (s.columns - 1) * s.gapX;
  const height = s.marginTop + s.rows * d.height + (s.rows - 1) * s.gapY;
  if (width > A4.width + SLACK) return `${s.columns} columns need ${width.toFixed(1)} mm, but A4 is 210 mm wide. Use fewer columns or smaller gaps.`;
  if (height > A4.height + SLACK) return `${s.rows} rows need ${height.toFixed(1)} mm, but A4 is 297 mm high. Use fewer rows or smaller gaps.`;
  return null;
}

/** Columns, rows and centred margins that fill an A4 sheet with this label. */
export function fitA4(d: Pick<LabelDesign, "width" | "height">, gapX = 2, gapY = 2): Pick<LabelSheet, "columns" | "rows" | "gapX" | "gapY" | "marginLeft" | "marginTop"> {
  const edge = 5;
  const columns = Math.min(10, Math.max(1, Math.floor((A4.width - 2 * edge + gapX) / (d.width + gapX))));
  const rows = Math.min(40, Math.max(1, Math.floor((A4.height - 2 * edge + gapY) / (d.height + gapY))));
  const round = (n: number) => Math.max(0, Math.round(n * 10) / 10);
  return { columns, rows, gapX, gapY, marginLeft: round((A4.width - columns * d.width - (columns - 1) * gapX) / 2), marginTop: round((A4.height - rows * d.height - (rows - 1) * gapY) / 2) };
}

export const pagesFor = (labels: number, s: LabelSheet, start = 1) => (labels === 0 ? 0 : s.paper === "thermal" ? labels : Math.ceil((labels + start - 1) / (s.columns * s.rows)));

const show = (...on: LabelField[]) => Object.fromEntries(LABEL_FIELDS.map((f) => [f.value, on.includes(f.value)])) as Record<LabelField, boolean>;
export const FIELDS_OF: Record<LabelType, Record<LabelField, boolean>> = {
  barcode: show("article", "size", "colour", "barcode", "number"),
  qr: show("productName", "article", "size", "colour", "qr"),
  combined: show("productName", "article", "size", "colour", "price", "barcode", "number", "qr"),
  info: show("shopName", "productName", "article", "size", "colour", "mrp", "price", "barcode", "number"),
  price: show("productName", "article", "size", "mrp", "price", "barcode", "number"),
};

const thermal: LabelSheet = { paper: "thermal", dpi: 203, columns: 1, rows: 1, gapX: 0, gapY: 0, marginLeft: 0, marginTop: 0 };
const design = (type: LabelType, width: number, height: number, more: Partial<LabelDesign> = {}): LabelDesign => ({ type, width, height, margin: 1.5, textSize: 100, show: FIELDS_OF[type], footer: "", ...more });
const a4 = (d: LabelDesign, gap = 2): LabelSheet => ({ ...thermal, paper: "a4", ...fitA4(d, gap, gap) });

export type Template = { id: string; name: string; builtIn: boolean; isDefault: boolean; design: LabelDesign; sheet: LabelSheet };
const builtIn = (id: string, name: string, d: LabelDesign, sheet: LabelSheet = thermal): Template => ({ id, name, builtIn: true, isDefault: false, design: d, sheet });

const wide = design("info", 60, 40, { margin: 2 });
const small = design("info", 38, 25);
export const BUILT_IN_TEMPLATES: readonly Template[] = [
  builtIn("standard", "Standard shoe box, 50 × 25", design("info", 50, 25)),
  builtIn("small", "Small barcode, 38 × 25", design("barcode", 38, 25)),
  builtIn("details", "Product details, 50 × 40", design("info", 50, 40, { margin: 2 })),
  builtIn("both", "Barcode and QR, 60 × 40", design("combined", 60, 40, { margin: 2 })),
  builtIn("qr", "QR, 50 × 25", design("qr", 50, 25)),
  builtIn("price", "Shelf price, 50 × 30", design("price", 50, 30)),
  builtIn("a4-small", "A4 sheet, 38 × 25", small, a4(small)),
  builtIn("a4-large", "A4 sheet, 60 × 40", wide, a4(wide)),
];
