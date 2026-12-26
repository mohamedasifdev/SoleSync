import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import PDFDocument from "pdfkit";
import { LOGO_MM, QR_MM, ROLL } from "./html";
import { amount, plainAmount, type DocLine, type DocRow, type ReceiptDoc } from "./model";
import type { ReceiptFormat } from "./settings";

/**
 * Receipts as real PDFs: drawn text with embedded fonts, so they can be
 * selected and searched, and a vector QR code. Drawn from the same description
 * as the print view. Works in memory with plain JavaScript and font files
 * shipped with the app (see outputFileTracingIncludes), so it runs on Vercel.
 */

const MM = 72 / 25.4;
const INK = "#000000";
const FOREST = "#0c3427";
const SOFT = "#3d4f47";
const RULE = "#b9c9c1";

let fonts: Promise<Record<"L" | "LB" | "T" | "TB", Buffer>> | null = null;
export function loadFonts() {
  fonts ??= Promise.all(["PlusJakartaSans-Regular", "PlusJakartaSans-Bold", "NotoSansTamil-Regular", "NotoSansTamil-Bold"].map((f) => readFile(path.join(process.cwd(), "assets", "fonts", `${f}.ttf`)))).then(([L, LB, T, TB]) => ({ L, LB, T, TB }));
  // A failed read may be retried on the next request.
  fonts.catch(() => (fonts = null));
  return fonts;
}

type Style = { size: number; bold?: boolean; color?: string };
type Run = { text: string; tamil: boolean };
const TAMIL = /[\u0B80-\u0BFF\u200C\u200D]+/g;

/** Splits text where the script changes; each font draws only what it holds. */
function runs(text: string): Run[] {
  const out: Run[] = [];
  let at = 0;
  for (const m of text.matchAll(TAMIL)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index), tamil: false });
    out.push({ text: m[0], tamil: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), tamil: false });
  return out;
}

const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

export class Pen {
  y = 0;
  constructor(readonly doc: PDFKit.PDFDocument) {}

  private use(run: Run, s: Style) {
    // Noto Sans Tamil is drawn larger than Jakarta at the same size.
    return this.doc.font(`${run.tamil ? "T" : "L"}${s.bold ? "B" : ""}`).fontSize(run.tamil ? s.size * 0.92 : s.size);
  }
  /** Figures of equal width, so amounts line up. */
  private options = { lineBreak: false, features: ["tnum"] } as const;

  width(text: string, s: Style) {
    return runs(text).reduce((w, r) => w + this.use(r, s).widthOfString(r.text, this.options as unknown as PDFKit.Mixins.TextOptions), 0);
  }

  wrap(text: string, max: number, s: Style): string[] {
    const out: string[] = [];
    for (const paragraph of text.split(/\r?\n/)) {
      let line = "";
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${word}` : word;
        if (this.width(next, s) <= max) {
          line = next;
          continue;
        }
        if (line) out.push(line);
        line = word;
        // A single word longer than the line is cut between characters.
        while (this.width(line, s) > max) {
          let part = "";
          for (const { segment } of graphemes.segment(line)) {
            if (part && this.width(part + segment, s) > max) break;
            part += segment;
          }
          out.push(part);
          line = line.slice(part.length);
        }
      }
      out.push(line);
    }
    return out;
  }

  /** One line at a baseline. */
  line(text: string, x: number, baseline: number, s: Style) {
    for (const r of runs(text)) {
      const d = this.use(r, s).fillColor(s.color ?? INK);
      const width = d.widthOfString(r.text, this.options as unknown as PDFKit.Mixins.TextOptions);
      // Vowel signs are drawn out of order; the real text is attached for search and copying.
      if (r.tamil) d.markContent("Span", { actual: r.text } as PDFKit.Mixins.MarkingOptions);
      d.text(r.text, x, baseline, { ...this.options, baseline: "alphabetic" } as unknown as PDFKit.Mixins.TextOptions);
      if (r.tamil) d.endMarkedContent();
      x += width;
    }
  }

  /** A paragraph at y; returns the y below it. */
  text(text: string, x: number, y: number, width: number, s: Style, align: "left" | "center" | "right" = "left") {
    const height = s.size * 1.36;
    for (const l of this.wrap(text, width, s)) {
      const w = align === "left" ? 0 : this.width(l, s);
      this.line(l, align === "left" ? x : align === "right" ? x + width - w : x + (width - w) / 2, y + s.size * 1.02, s);
      y += height;
    }
    return y;
  }
  heightOf = (text: string, width: number, s: Style) => (text ? this.wrap(text, width, s).length * s.size * 1.36 : 0);

  private valueWidth = (value: string, width: number, s: Style) => Math.min(Math.max(...value.split("\n").map((l) => this.width(l, s))), width * 0.62);

  /** Label on the left, value on the right; a long label wraps beside the value. */
  pair(r: DocRow, x: number, y: number, width: number, s: Style) {
    const value = this.valueWidth(r.value, width, s);
    const label = Math.max(width - value - 2 * MM, width * 0.35);
    return Math.max(this.text(r.label, x, y, label, s), this.text(r.value, x + label, y, width - label, s, "right"));
  }
  pairHeight(r: DocRow, width: number, s: Style) {
    const value = this.valueWidth(r.value, width, s);
    const label = Math.max(width - value - 2 * MM, width * 0.35);
    return Math.max(this.heightOf(r.label, label, s), this.heightOf(r.value, width - label, s));
  }

  rule(x: number, y: number, width: number, weight = 1, color = INK) {
    this.doc.moveTo(x, y).lineTo(x + width, y).lineWidth(weight).strokeColor(color).stroke();
  }

  qr(q: NonNullable<ReceiptDoc["qr"]>, x: number, y: number, size: number) {
    const unit = size / (q.size + 8);
    this.doc.save().translate(x + 4 * unit, y + 4 * unit).scale(unit).path(q.path).fill(INK).restore();
  }

  /** The logo, or nothing when it cannot be drawn: a bill never fails over a picture. */
  logo(image: Buffer | null, x: number, y: number, maxWidth: number, maxHeight: number, center: boolean) {
    if (!image) return y;
    try {
      const img = (this.doc as unknown as { openImage: (b: Buffer) => { width: number; height: number } }).openImage(image);
      const k = Math.min(maxWidth / img.width, maxHeight / img.height);
      this.doc.image(image, center ? x + (maxWidth - img.width * k) / 2 : x, y, { width: img.width * k, height: img.height * k });
      return y + img.height * k + 2 * MM;
    } catch (error) {
      console.error("[receipts] logo skipped", (error as Error).message);
      return y;
    }
  }
}

async function create(size: [number, number], doc: ReceiptDoc) {
  const f = await loadFonts();
  const pdf = new PDFDocument({ size, margin: 0, bufferPages: true, font: f.L as unknown as string, lang: doc.lang, info: { Title: `${doc.title} ${doc.number}`, Author: doc.shop.name, Creator: "SoleSync", Producer: "SoleSync" } });
  for (const [name, data] of Object.entries(f)) pdf.registerFont(name, data);
  return pdf;
}

export function finish(pdf: PDFKit.PDFDocument) {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    pdf.on("data", (c: Buffer) => chunks.push(c));
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.on("error", reject);
    pdf.end();
  });
}

// --- Thermal rolls ------------------------------------------------------------------

function drawThermal(p: Pen, doc: ReceiptDoc, f: "58mm" | "80mm", image: Buffer | null) {
  const wide = f === "80mm";
  const W = ROLL[f].body * MM;
  const X = ((ROLL[f].page - ROLL[f].body) / 2) * MM;
  const { shop, labels: L } = doc;
  const body: Style = { size: wide ? 8.75 : 8 };
  const bold: Style = { ...body, bold: true };
  const small: Style = { size: body.size * 0.92 };
  let y = 2 * MM;
  const write = (t: string, s: Style = body, align: "left" | "center" = "left") => {
    if (t) y = p.text(t, X, y, W, s, align);
  };
  const pair = (r: DocRow, s: Style = body) => {
    y = p.pair(r, X, y, W, s);
  };
  const section = (heading = "") => {
    y += 1.8 * MM;
    p.rule(X, y, W);
    y += 1.6 * MM;
    write(heading, bold);
  };

  y = p.logo(image, X, y, W, LOGO_MM.thermal[shop.logoSize] * MM, true);
  write(shop.name, { size: wide ? 14 : 11.5, bold: true }, "center");
  for (const t of [shop.branch, shop.address, ...shop.contact, shop.gstin && `GSTIN ${shop.gstin}`, shop.state && `${L.state}: ${shop.state}`]) write(t, body, "center");

  section();
  write(doc.title, { size: body.size * 1.12, bold: true }, "center");
  if (doc.kind === "return") write(doc.subtitle, body, "center");
  if (doc.banner) {
    const h = p.heightOf(doc.banner, W - 4 * MM, { size: 15, bold: true }) + 2 * MM;
    p.doc.rect(X + 1, y + MM, W - 2, h).lineWidth(2).strokeColor(INK).stroke();
    p.text(doc.banner, X + 2 * MM, y + 2 * MM, W - 4 * MM, { size: 15, bold: true }, "center");
    y += h + 2 * MM;
  }
  doc.facts.forEach((r) => pair(r));

  if (doc.party) {
    section();
    write(`${L.billTo}: ${doc.party.name}`, bold);
    doc.party.rows.forEach((r) => write(r));
  }

  for (const g of doc.groups) {
    section(g.heading);
    g.lines.forEach((l: DocLine, i) => {
      if (i || g.heading) y += 1.2 * MM;
      const qty = l.unitPaise === null ? `${l.quantity} ${l.quantity === 1 ? L.pair : L.pairs}` : `${l.quantity} × ${amount(l.unitPaise)}`;
      const tax = doc.supply === "none" ? "" : [l.hsn && `HSN ${l.hsn}`, `GST ${l.rate}%`].filter(Boolean).join(", ");
      write(l.name, bold);
      write(l.detail);
      if (!wide) write(tax);
      pair({ label: wide && tax ? `${qty}, ${tax}` : qty, value: plainAmount(l.totalPaise) });
      if (l.discountPaise) write(`${L.discount} ${amount(-l.discountPaise)}`);
      write(l.note);
    });
  }

  section();
  doc.totals.forEach((r) => pair(r));
  y += MM;
  p.rule(X, y, W);
  y += 0.8 * MM;
  pair(doc.grand, { size: wide ? 13.5 : 11.5, bold: true });
  doc.settle.forEach((r) => pair(r));

  if (doc.taxes.length) {
    section(L.gstSummary);
    const inter = doc.supply === "inter";
    if (wide) {
      const cols = inter ? [0.4, 0.32, 0.28] : [0.31, 0.27, 0.21, 0.21];
      const row = (cells: string[], s: Style) => {
        let x = X;
        y = Math.max(
          ...cells.map((c, i) => {
            const w = cols[i] * W;
            const end = p.text(c, x, y, w - (i ? 0 : 1), s, i ? "right" : "left");
            x += w;
            return end;
          }),
        );
      };
      row([L.rate, L.taxable, ...(inter ? ["IGST"] : ["CGST", "SGST"])], { ...small, bold: true });
      for (const t of doc.taxes) row([`${t.rate}%${t.hsn ? ` (${t.hsn})` : ""}`, plainAmount(t.taxablePaise), ...(inter ? [plainAmount(t.igstPaise)] : [plainAmount(t.cgstPaise), plainAmount(t.sgstPaise)])], small);
    } else {
      for (const t of doc.taxes) pair({ label: `${plainAmount(t.taxablePaise)} × ${t.rate}%`, value: inter ? `IGST ${plainAmount(t.igstPaise)}` : `CGST ${plainAmount(t.cgstPaise)}\nSGST ${plainAmount(t.sgstPaise)}` });
    }
  }

  section(doc.payHeading);
  doc.payments.forEach((r) => pair(r));
  write(doc.status);
  if (doc.later.length) {
    section(L.later);
    doc.later.forEach((r) => pair(r));
  }
  for (const t of doc.statutory) {
    section();
    write(t, small);
  }
  if (doc.policy) {
    section(L.policy);
    write(doc.policy, small);
  }
  section();
  if (doc.qr) {
    const size = QR_MM[f] * MM;
    p.qr(doc.qr, X + (W - size) / 2, y, size);
    y += size;
    write(L.scan, small, "center");
    y += MM;
  }
  write(doc.thanks, bold, "center");
  write(doc.footer, body, "center");
  y += MM;
  write("Powered by SoleSync", small, "center");
  return y + 3 * MM;
}

async function thermal(doc: ReceiptDoc, f: "58mm" | "80mm", image: Buffer | null) {
  const width = ROLL[f].page * MM;
  // Drawn once on an endless page to learn its length, then on a page of exactly that length.
  const height = drawThermal(new Pen(await create([width, 14_000], doc)), doc, f, image);
  const pdf = await create([width, Math.max(height, width + 1)], doc);
  drawThermal(new Pen(pdf), doc, f, image);
  return finish(pdf);
}

// --- A4 -----------------------------------------------------------------------------

async function a4(doc: ReceiptDoc, image: Buffer | null) {
  const W = 210 * MM;
  const H = 297 * MM;
  const X = 12 * MM;
  const width = W - 2 * X;
  const bottom = H - 16 * MM;
  const pdf = await create([W, H], doc);
  const p = new Pen(pdf);
  const { shop, labels: L } = doc;
  const body: Style = { size: 9 };
  const bold: Style = { size: 9, bold: true };
  const soft: Style = { size: 9, color: SOFT };
  const head: Style = { size: 9, bold: true, color: FOREST };
  let y = 12 * MM;

  // Heading
  const leftW = 92 * MM;
  const rightW = width - leftW - 4 * MM;
  const rightX = X + width - rightW;
  let left = p.logo(image, X, y, 60 * MM, LOGO_MM.a4[shop.logoSize] * MM, false);
  left = p.text(shop.name, X, left, leftW, { size: 16, bold: true, color: FOREST });
  for (const t of [shop.branch, shop.address, shop.contact.join(", ")]) if (t) left = p.text(t, X, left, leftW, body);
  if (shop.gstin) left = p.text(`GSTIN ${shop.gstin}`, X, left, leftW, bold);
  if (shop.state) left = p.text(`${L.state}: ${shop.state}`, X, left, leftW, body);
  let right = p.text(doc.title, rightX, y, rightW, { size: 15, bold: true, color: FOREST }, "right");
  if (doc.subtitle) right = p.text(doc.subtitle, rightX, right, rightW, soft, "right");
  if (doc.banner) {
    const s: Style = { size: 13, bold: true };
    const w = p.width(doc.banner, s) + 6 * MM;
    pdf.rect(X + width - w, right + 2 * MM, w, 8 * MM).lineWidth(2).strokeColor(INK).stroke();
    p.text(doc.banner, X + width - w, right + 3.1 * MM, w, s, "center");
    right += 11 * MM;
  }
  y = Math.max(left, right) + 4 * MM;
  p.rule(X, y, width, 1.7, FOREST);
  y += 4 * MM;

  // Particulars and customer
  const half = width / 2 - 5 * MM;
  let facts = y;
  const rows = [...doc.facts, ...doc.moreFacts];
  const labelW = Math.min(half * 0.5, Math.max(...rows.map((r) => p.width(r.label, soft))) + 5 * MM);
  for (const r of rows) facts = Math.max(p.text(r.label, X, facts, labelW - 2 * MM, soft), p.text(r.value, X + labelW, facts, half - labelW, bold)) + 1;
  let party = y;
  if (doc.party) {
    const px = X + width / 2 + 5 * MM;
    party = p.text(L.billTo, px, party, half, soft);
    party = p.text(doc.party.name, px, party, half, bold);
    for (const r of doc.party.rows) party = p.text(r, px, party, half, body);
  }
  y = Math.max(facts, party) + 4 * MM;

  // Items
  const gst = doc.supply !== "none";
  const inter = doc.supply === "inter";
  const all = doc.groups.flatMap((g) => g.lines);
  const priced = all.some((l) => l.unitPaise !== null);
  const discounted = all.some((l) => l.discountPaise);
  type Col = { head: string; w: number; right?: boolean; cell: (l: DocLine, i: number) => string; bold?: boolean };
  const col = (c: Omit<Col, "w">): Col => ({ ...c, w: 0 });
  const cols: Col[] = [
    col({ head: "#", cell: (_, i) => String(i) }),
    col({ head: L.item, cell: () => "" }),
    ...(gst ? [col({ head: "HSN", cell: (l) => l.hsn || "—" })] : []),
    col({ head: L.qty, right: true, cell: (l) => String(l.quantity) }),
    ...(priced ? [col({ head: doc.priceIncludesTax ? L.priceWithTax : L.price, right: true, cell: (l) => (l.unitPaise === null ? "" : plainAmount(l.unitPaise)) })] : []),
    ...(discounted ? [col({ head: L.discount, right: true, cell: (l) => (l.discountPaise ? plainAmount(l.discountPaise) : "—") })] : []),
    ...(gst
      ? [
          col({ head: L.taxable, right: true, cell: (l) => plainAmount(l.taxablePaise) }),
          col({ head: L.gst, right: true, cell: (l) => (inter ? `IGST ${l.rate}%\n${plainAmount(l.igstPaise)}` : `CGST ${l.rate / 2}% ${plainAmount(l.cgstPaise)}\nSGST ${l.rate / 2}% ${plainAmount(l.sgstPaise)}`) }),
        ]
      : []),
    col({ head: L.amount, right: true, bold: true, cell: (l) => plainAmount(l.totalPaise) }),
  ];
  const cell: Style = { size: 8.25 };
  const pad = 3.4;
  // Every column is as wide as its longest amount or heading word, so no amount is cut; the item gets the rest.
  cols.forEach((c, i) => {
    if (i === 1) return;
    const texts = new Set(all.flatMap((l) => c.cell(l, all.length).split("\n")));
    const widest = Math.max(...c.head.split(" ").map((t) => p.width(t, { ...cell, bold: true })), ...[...texts].map((t) => p.width(t, { ...cell, bold: c.bold })));
    c.w = widest + 0.5 + (i ? pad : 0) + (i === cols.length - 1 ? 0 : pad);
  });
  cols[1].w = width - cols.reduce((sum, c) => sum + c.w, 0);
  const cells = (texts: string[], styles: (i: number) => Style, top: number, columns = cols) => {
    let x = X;
    let end = top;
    columns.forEach((c, i) => {
      const last = i === columns.length - 1;
      end = Math.max(end, p.text(texts[i], x + (i ? pad : 0), top, c.w - (i ? pad : 0) - (last ? 0 : pad), styles(i), c.right ? "right" : "left"));
      x += c.w;
    });
    return end;
  };
  const tableHead = () => {
    // Headings sit on the rule, whatever the number of lines in each.
    const s: Style = { ...cell, bold: true };
    const height = Math.max(...cols.map((c, i) => p.heightOf(c.head, c.w - (i ? pad : 0) - (i === cols.length - 1 ? 0 : pad), s)));
    let x = X;
    cols.forEach((c, i) => {
      const w = c.w - (i ? pad : 0) - (i === cols.length - 1 ? 0 : pad);
      p.text(c.head, x + (i ? pad : 0), y + height - p.heightOf(c.head, w, s), w, s, c.right ? "right" : "left");
      x += c.w;
    });
    y += height + 1.2 * MM;
    p.rule(X, y, width, 0.85, FOREST);
  };
  const newPage = (withHead: boolean) => {
    pdf.addPage({ size: [W, H], margin: 0 });
    y = 12 * MM;
    p.text(`${shop.name}, ${doc.title} ${doc.number}`, X, y, width, soft);
    y += 8 * MM;
    if (withHead) tableHead();
  };
  tableHead();
  const itemW = cols[1].w - 2 * pad;
  let n = 0;
  for (const g of doc.groups) {
    if (g.heading) {
      if (y + 22 * MM > bottom) newPage(true);
      y = p.text(g.heading, X, y + 3 * MM, width, head) + 1;
    }
    for (const l of g.lines) {
      n += 1;
      const height = Math.max(p.heightOf(l.name, itemW, bold) + p.heightOf(l.detail, itemW, cell) + p.heightOf(l.note, itemW, cell), gst ? cell.size * 1.36 * 2 : 0) + 3.2 * MM;
      if (y + height > bottom) newPage(true);
      const top = y + 1.6 * MM;
      let item = p.text(l.name, X + cols[0].w + pad, top, itemW, bold);
      if (l.detail) item = p.text(l.detail, X + cols[0].w + pad, item, itemW, { ...cell, color: SOFT });
      if (l.note) item = p.text(l.note, X + cols[0].w + pad, item, itemW, cell);
      y = Math.max(item, cells(cols.map((c) => c.cell(l, n)), (i) => ({ ...cell, bold: cols[i].bold }), top)) + 1.6 * MM;
      p.rule(X, y, width, 0.4, RULE);
    }
  }

  // Summary: GST on the left, amounts and payment on the right
  const sumW = 72 * MM;
  const sumX = X + width - sumW;
  const taxW = width - sumW - 12 * MM;
  const grand: Style = { size: 13, bold: true };
  const height =
    [...doc.totals, ...doc.settle, ...doc.payments, ...doc.later].reduce((h, r) => h + p.pairHeight(r, sumW, body), 0) + p.pairHeight(doc.grand, sumW, grand) + p.heightOf(doc.status, sumW, body) + (doc.later.length ? 34 : 20) + 14 * MM;
  const notes = (doc.taxes.length ? doc.taxes.length * 18 + 48 : 0) + doc.statutory.reduce((h, t) => h + p.heightOf(t, taxW, bold) + 4 * MM, 0) + (doc.policy ? p.heightOf(L.policy, taxW, head) + p.heightOf(doc.policy, taxW, body) + 4 * MM : 0);
  if (y + Math.max(height, notes + 5 * MM) > bottom) newPage(false);
  y += 5 * MM;
  let sum = y;
  for (const r of doc.totals) sum = p.pair(r, sumX, sum, sumW, body);
  sum += 1.5 * MM;
  p.rule(sumX, sum, sumW, 1.1, FOREST);
  sum = p.pair(doc.grand, sumX, sum + 1.5 * MM, sumW, grand) + 1.2 * MM;
  p.rule(sumX, sum, sumW, 1.1, FOREST);
  sum += 1.5 * MM;
  for (const r of doc.settle) sum = p.pair(r, sumX, sum, sumW, body);
  sum = p.text(doc.payHeading, sumX, sum + 3 * MM, sumW, head);
  for (const r of doc.payments) sum = p.pair(r, sumX, sum, sumW, body);
  if (doc.status) sum = p.text(doc.status, sumX, sum, sumW, body);
  if (doc.later.length) {
    sum = p.text(L.later, sumX, sum + 3 * MM, sumW, head);
    for (const r of doc.later) sum = p.pair(r, sumX, sum, sumW, body);
  }
  let tax = y;
  if (doc.taxes.length) {
    tax = p.text(L.gstSummary, X, tax, taxW, head) + MM;
    const tc = (inter ? [["HSN", 0.25], [L.rate, 0.15], [L.taxable, 0.32], ["IGST", 0.28]] : [["HSN", 0.2], [L.rate, 0.13], [L.taxable, 0.27], ["CGST", 0.2], ["SGST", 0.2]]).map(([h, w], i) => ({ head: String(h), w: Number(w) * taxW, right: i > 0, cell: () => "" })) as Col[];
    tax = cells(tc.map((c) => c.head), () => ({ ...cell, bold: true }), tax, tc) + MM;
    p.rule(X, tax, taxW, 0.85, FOREST);
    for (const t of doc.taxes) {
      tax = cells([t.hsn || "—", `${t.rate}%`, plainAmount(t.taxablePaise), ...(inter ? [plainAmount(t.igstPaise)] : [plainAmount(t.cgstPaise), plainAmount(t.sgstPaise)])], () => cell, tax + MM, tc) + MM;
      p.rule(X, tax, taxW, 0.4, RULE);
    }
  }
  for (const t of doc.statutory) tax = p.text(t, X, tax === y ? tax : tax + 4 * MM, taxW, bold);
  if (doc.policy) tax = p.text(doc.policy, X, p.text(L.policy, X, tax === y ? tax : tax + 4 * MM, taxW, head), taxW, body);
  y = Math.max(sum, tax) + 7 * MM;

  // The closing lines on the left, the signature on the right
  const signW = 60 * MM;
  const qr = doc.qr ? QR_MM.a4 * MM : 0;
  const fx = doc.qr ? X + qr + 5 * MM : X;
  const footW = X + width - fx - (doc.signature ? signW + 8 * MM : 0);
  const closing: [string, Style][] = [[doc.qr ? L.scan : "", body], [doc.thanks, head], [doc.footer, body], ["Powered by SoleSync", soft]];
  const footH = closing.reduce((h, [t, s]) => h + p.heightOf(t, footW, s), 0);
  const endH = Math.max(qr, footH, doc.signature ? 26 * MM : 0);
  if (y + endH > bottom) newPage(false);
  if (doc.qr) p.qr(doc.qr, X, y, qr);
  let foot = y + Math.max(0, (qr - footH) / 2);
  for (const [t, s] of closing) if (t) foot = p.text(t, fx, foot, footW, s);
  if (doc.signature) {
    const sx = X + width - signW;
    p.text(`${L.forShop} ${shop.name}`, sx, y, signW, body, "right");
    p.rule(sx, y + endH - 6 * MM, signW, 0.6);
    p.text(L.signatory, sx, y + endH - 5 * MM, signW, body, "right");
  }

  // Every page: its number and, on a cancelled bill, the mark across it
  const { count } = pdf.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    pdf.switchToPage(i);
    p.text(`${L.page} ${i + 1} / ${count}`, X, H - 11 * MM, width, { size: 8, color: SOFT }, "right");
    if (doc.banner) {
      const s: Style = { size: 60, bold: true, color: FOREST };
      const w = p.width(doc.banner, s);
      const fit = Math.min(1, (W * 0.95) / w);
      pdf.save().opacity(0.08).rotate(-30, { origin: [W / 2, H / 2] });
      p.line(doc.banner, (W - w * fit) / 2, H / 2, { ...s, size: 60 * fit });
      pdf.restore();
      pdf.opacity(1);
    }
  }
  return finish(pdf);
}

export async function receiptPdf(doc: ReceiptDoc, format: ReceiptFormat, logo: Buffer | null = null): Promise<Buffer> {
  return format === "a4" ? a4(doc, logo) : thermal(doc, format, logo);
}
