import { deflateRawSync } from "node:zlib";
import { rupees } from "@/lib/inventory/csv";
import type { CellType, Head, Report } from "./types";
import { show } from "./format";

/**
 * A small Excel writer: real numbers, dates and formats, no library. Text is
 * written as inline strings, which Excel never runs as a formula, so a product
 * called "=1+1" stays text, and codes keep their leading zeros.
 */

// --- Zip ---------------------------------------------------------------------------

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(b: Buffer) {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(files: [string, string][]) {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [name, text] of files) {
    const raw = Buffer.from(text, "utf8");
    const data = deflateRawSync(raw);
    const path = Buffer.from(name, "utf8");
    const meta = Buffer.alloc(26);
    meta.writeUInt16LE(20, 0);
    meta.writeUInt16LE(0x0800, 2); // names are UTF-8
    meta.writeUInt16LE(8, 4);
    meta.writeUInt16LE(0x21, 8); // 1 January 1980
    meta.writeUInt32LE(crc32(raw), 10);
    meta.writeUInt32LE(data.length, 14);
    meta.writeUInt32LE(raw.length, 18);
    meta.writeUInt16LE(path.length, 22);
    parts.push(Buffer.from([0x50, 0x4b, 3, 4]), meta, path, data);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    central.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), meta, tail, path);
    at += 30 + path.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}

// --- Sheets ------------------------------------------------------------------------

/** XML text. Control characters are not allowed in XML at all, so they are dropped. */
const esc = (v: string) =>
  v
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const column = (i: number): string => (i < 26 ? "" : column(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));
/** Days since Excel's day zero. */
const serial = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / 864e5) + 25569;

// Positions in <cellXfs> below.
const S = { text: 0, title: 1, head: 2, money: 3, int: 4, decimal: 5, pct: 6, date: 7, bold: 8, note: 9 };
const TOTAL: Partial<Record<CellType, number>> = { money: 10, int: 11, decimal: 12 };

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="4"><numFmt numFmtId="164" formatCode="[$₹-4009]\\ #,##0.00;\\-[$₹-4009]\\ #,##0.00"/><numFmt numFmtId="165" formatCode="0.00%"/><numFmt numFmtId="166" formatCode="dd\\ mmm\\ yyyy"/><numFmt numFmtId="167" formatCode="#,##0.00"/></numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="15"/><color rgb="FF0C3427"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><sz val="10"/><color rgb="FF66776F"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE6F4EC"/></patternFill></fill></fills><borders count="2"><border/><border><left/><right/><top style="thin"><color rgb="FF0C3427"/></top><bottom/></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="13"><xf/><xf fontId="1" applyFont="1"/><xf fontId="2" fillId="2" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="3" applyNumberFormat="1"/><xf numFmtId="167" applyNumberFormat="1"/><xf numFmtId="165" applyNumberFormat="1"/><xf numFmtId="166" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left"/></xf><xf fontId="2" applyFont="1"/><xf fontId="3" applyFont="1"/><xf numFmtId="164" fontId="2" borderId="1" applyNumberFormat="1" applyFont="1" applyBorder="1"/><xf numFmtId="3" fontId="2" borderId="1" applyNumberFormat="1" applyFont="1" applyBorder="1"/><xf numFmtId="167" fontId="2" borderId="1" applyNumberFormat="1" applyFont="1" applyBorder="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

class Sheet {
  private rows: string[] = [];
  private row = 0;
  widths: number[] = [];
  frozen = 0;
  filter = "";

  private cell(i: number, value: string | number | null | undefined, type: CellType, style?: number) {
    const ref = `${column(i)}${this.row}`;
    if (value === null || value === undefined || value === "") return style === undefined ? "" : `<c r="${ref}" s="${style}"/>`;
    if (typeof value === "number") {
      const v = type === "money" ? rupees(value) : type === "pct" ? Math.round(value * 100) / 10_000 : value;
      return `<c r="${ref}" s="${style ?? S[type as "money"] ?? 0}"><v>${v}</v></c>`;
    }
    if (type === "date" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return `<c r="${ref}" s="${style ?? S.date}"><v>${serial(value)}</v></c>`;
    return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ""}><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
  }
  add(cells: { value: string | number | null | undefined; type?: CellType; style?: number }[], measure = true) {
    this.row += 1;
    this.rows.push(`<row r="${this.row}">${cells.map((c, i) => this.cell(i, c.value, c.type ?? "text", c.style)).join("")}</row>`);
    if (measure) cells.forEach((c, i) => (this.widths[i] = Math.min(48, Math.max(this.widths[i] ?? 9, show(c.value, c.type ?? "text").length + 3))));
    return this.row;
  }
  gap() {
    this.row += 1;
  }
  xml() {
    const pane = this.frozen ? `<sheetView workbookViewId="0"><pane ySplit="${this.frozen}" topLeftCell="A${this.frozen + 1}" activePane="bottomLeft" state="frozen"/></sheetView>` : `<sheetView workbookViewId="0"/>`;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews>${pane}</sheetViews><cols>${(this.widths.length ? this.widths : [12]).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${this.rows.join("")}</sheetData>${this.filter ? `<autoFilter ref="${this.filter}"/>` : ""}<pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="0"/></worksheet>`;
  }
}

/** Excel's rules for a sheet name: 31 characters, none of []:*?/\, each used once. */
function sheetName(title: string, used: Set<string>) {
  const base = title.replace(/[[\]:*?/\\']/g, " ").replace(/\s+/g, " ").trim().slice(0, 31) || "Sheet";
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base.slice(0, 28)} ${n}`;
  used.add(name.toLowerCase());
  return name;
}

/** One sheet with the summary, then one for each table. */
export function reportXlsx(report: Report, head: Head): Buffer {
  const used = new Set<string>();
  const sheets: { name: string; xml: string }[] = [];

  const first = new Sheet();
  first.add([{ value: head.shop, style: S.title }], false);
  first.add([{ value: head.title, style: S.bold }], false);
  const facts: [string, string][] = [["Period", head.period], ["Branch", head.branch], ...(head.compared ? [["Compared with", head.compared] as [string, string]] : []), ...head.filters.map((f) => ["Filter", f] as [string, string]), ...(head.gstin ? [["GSTIN", head.gstin] as [string, string]] : []), ["Made on", head.generated]];
  for (const [k, v] of facts) first.add([{ value: k, style: S.note }, { value: v }], false);
  first.widths = [34, 20, 20, 90];
  if (report.metrics.length) {
    first.gap();
    const compared = Boolean(head.compared) && report.metrics.some((m) => m.previous !== undefined);
    first.add([{ value: "Summary", style: S.head }, { value: "Amount", style: S.head }, ...(compared ? [{ value: "Previous period", style: S.head }] : []), { value: "How it is worked out", style: S.head }], false);
    for (const m of report.metrics) first.add([{ value: m.label }, { value: m.value ?? "Not known", type: m.type }, ...(compared ? [{ value: m.previous ?? null, type: m.type }] : []), { value: m.help, style: S.note }], false);
    if (!compared) first.widths = [34, 20, 90];
  }
  const cut = report.tables.filter((t) => t.truncated).map((t) => `${t.title}: this file holds the first ${t.rows.length.toLocaleString("en-IN")} of ${(t.total ?? t.rows.length).toLocaleString("en-IN")} rows. Choose a shorter period for the rest.`);
  for (const [title, list] of [["Please note", [...cut, ...report.warnings]], ["How to read this", report.notes]] as const) {
    if (!list.length) continue;
    first.gap();
    first.add([{ value: title, style: S.bold }], false);
    for (const n of list) first.add([{ value: n }], false);
  }
  first.gap();
  first.add([{ value: "Powered by SoleSync", style: S.note }], false);
  sheets.push({ name: sheetName("Summary", used), xml: first.xml() });

  for (const t of report.tables) {
    const s = new Sheet();
    s.add(t.columns.map((c) => ({ value: c.label, style: S.head })));
    s.frozen = 1;
    for (const r of t.rows) s.add(t.columns.map((c) => ({ value: r.cells[c.key], type: c.type })));
    if (t.rows.length) s.filter = `A1:${column(t.columns.length - 1)}${t.rows.length + 1}`;
    else s.add([{ value: t.empty ?? "Nothing to show." }], false);
    if (t.totals) s.add(t.columns.map((c, i) => (i === 0 ? { value: "Total", style: S.bold } : { value: t.totals![c.key], type: c.type, style: c.type === "pct" ? S.pct : TOTAL[c.type] })));
    sheets.push({ name: sheetName(t.title, used), xml: s.xml() });
  }

  const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const X = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`;
  return zip([
    ["[Content_Types].xml", `${X}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${X}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${X}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", STYLES],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, s.xml] as [string, string]),
  ]);
}
