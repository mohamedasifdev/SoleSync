/**
 * Minimal RFC 4180 CSV: quoted fields, escaped quotes, commas and line
 * breaks inside quotes, CRLF or LF, and a leading byte-order mark.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === "") quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  // Drop fully empty lines (a trailing newline, blank rows from spreadsheets).
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/**
 * One CSV cell. Text that a spreadsheet would run as a formula (=, +, -, @
 * at the start) is prefixed with an apostrophe, so an exported file cannot
 * carry a formula injection. Numbers are written as they are.
 */
function cell(value: string | number | null | undefined) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return String(value);
  let v = value;
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toCsv(header: string[], rows: (string | number | null | undefined)[][]) {
  return "\uFEFF" + [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** Paise as a plain rupee amount for spreadsheets: 129950 → 1299.5 (a number). */
export const rupees = (paise: number | null | undefined) => (paise === null || paise === undefined ? null : paise / 100);

export const IMPORT_COLUMNS = [
  "article_number",
  "product_name",
  "brand",
  "category",
  "subcategory",
  "gender",
  "material",
  "description",
  "purchase_price",
  "mrp",
  "selling_price",
  "gst_rate",
  "hsn_code",
  "size_system",
  "size",
  "colour",
  "colour_hex",
  "barcode",
  "branch_code",
  "opening_stock",
  "low_stock_threshold",
] as const;

export type ImportColumn = (typeof IMPORT_COLUMNS)[number];

export const REQUIRED_COLUMNS: ImportColumn[] = ["article_number", "product_name", "gender", "purchase_price", "mrp", "selling_price", "gst_rate", "size_system", "size", "colour"];
