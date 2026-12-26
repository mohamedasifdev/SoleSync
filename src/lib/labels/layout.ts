import { barsPath, code128, QUIET } from "@/lib/barcodes/code128";
import { sizeSystemLabel } from "@/lib/inventory/constants";
import type { LabelDesign, LabelSheet } from "./design";
import { labelQr } from "./qr";

/**
 * Where everything on a label goes, in millimetres. One description drives the
 * preview, the print page and the PDF, so all three are the same label. Pure.
 *
 * The codes come first: they get the space a scanner needs, and text is made
 * smaller, shortened or left out around them. A label whose code could not be
 * scanned is reported as a problem instead of being printed.
 */

export type LabelData = {
  shopName: string;
  productName: string;
  articleNumber: string;
  brand: string;
  sku: string;
  size: string;
  sizeSystem: string;
  colour: string;
  mrpPaise: number;
  pricePaise: number;
  /** The shop's own barcode. */
  barcode: string;
  /** productQr(variantId) */
  qr: string;
};

export type Mark =
  | { t: "path"; d: string; x: number; y: number; sx: number; sy: number; role: "bars" | "qr" }
  | { t: "text"; x: number; y: number; size: number; bold: boolean; text: string; anchor: "start" | "middle" | "end" }
  | { t: "logo"; x: number; y: number; w: number; h: number };
export type LabelLayout = { width: number; height: number; marks: Mark[]; /** Things left out or shortened. */ notes: string[]; /** Why this label cannot be printed, or null. */ problem: string | null };

// Advance widths of Plus Jakarta Sans, characters 32 to 126, in thousandths of the text size; digits are the equal-width ones.
const REGULAR = [170, 282, 395, 790, 646, 974, 734, 245, 295, 295, 479, 606, 270, 498, 286, 429, 600, 600, 600, 600, 600, 600, 600, 600, 600, 600, 286, 306, 606, 606, 606, 499, 929, 652, 693, 781, 742, 612, 581, 821, 736, 256, 383, 654, 531, 836, 736, 878, 643, 878, 641, 646, 512, 700, 652, 984, 597, 623, 584, 315, 429, 315, 606, 598, 352, 572, 667, 600, 667, 615, 393, 662, 573, 229, 229, 548, 229, 908, 573, 655, 667, 667, 338, 509, 388, 573, 517, 797, 487, 536, 449, 317, 300, 317, 606];
const BOLD = [178, 371, 498, 915, 647, 1046, 793, 311, 379, 379, 540, 660, 357, 600, 378, 506, 600, 600, 600, 600, 600, 600, 600, 600, 600, 600, 378, 398, 660, 660, 660, 583, 927, 712, 691, 774, 740, 595, 586, 808, 733, 279, 393, 679, 543, 893, 741, 878, 648, 878, 661, 647, 542, 718, 697, 1020, 661, 660, 571, 416, 506, 416, 660, 663, 381, 580, 672, 608, 672, 612, 406, 652, 593, 252, 252, 577, 252, 924, 593, 652, 672, 672, 374, 514, 413, 593, 566, 883, 558, 586, 481, 398, 395, 398, 660];

/** Width of text in mm at a size in mm. Letters outside the table (Tamil, accents) are taken as wide, so they never overflow. */
export function textWidth(text: string, size: number, bold: boolean) {
  let w = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    w += c >= 32 && c < 127 ? (bold ? BOLD : REGULAR)[c - 32] : c === 0x20b9 ? 690 : c < 0x250 ? 700 : 1050;
  }
  return (w * size) / 1000;
}

function cut(text: string, max: number, size: number, bold: boolean) {
  if (textWidth(text, size, bold) <= max) return text;
  const chars = [...text];
  while (chars.length && textWidth(`${chars.join("").trimEnd()}…`, size, bold) > max) chars.pop();
  return chars.length ? `${chars.join("").trimEnd()}…` : "";
}

/** Up to `lines` lines; the last one is shortened when the text is longer. */
function wrap(text: string, max: number, size: number, bold: boolean, lines: number) {
  const out: string[] = [];
  let rest = text.trim().replace(/\s+/g, " ");
  while (rest && out.length < lines) {
    if (out.length === lines - 1 || textWidth(rest, size, bold) <= max) {
      out.push(cut(rest, max, size, bold));
      break;
    }
    const words = rest.split(" ");
    let n = words.length;
    while (n > 0 && textWidth(words.slice(0, n).join(" "), size, bold) > max) n -= 1;
    // One word longer than the line: cut it here.
    if (n === 0) return [...out, cut(rest, max, size, bold)];
    out.push(words.slice(0, n).join(" "));
    rest = words.slice(n).join(" ");
  }
  return out;
}

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** The narrowest bar most scanners and phone cameras read dependably. */
const MIN_MODULE = 0.19;
const MAX_MODULE = 0.5;
const MIN_QR_MODULE = 0.3;
const MIN_BARS = 5;
const LEADING = 1.24;
/** Below this, text is too small to read. */
const MIN_TEXT = 1.55;

type Row = { key: string; name: string; size: number; bold: boolean; text: string; tail?: string; /** Dropped first when there is no room; higher goes earlier. */ drop: number; wrap?: boolean };

export function layoutLabel(design: LabelDesign, sheet: Pick<LabelSheet, "paper" | "dpi">, data: LabelData, hasLogo = false): LabelLayout {
  const { width: W, height: H, margin: M, show } = design;
  const marks: Mark[] = [];
  const notes: string[] = [];
  const done = (problem: string | null): LabelLayout => ({ width: W, height: H, marks, notes, problem });
  const iw = W - 2 * M;
  const ih = H - 2 * M;
  if (iw < 10 || ih < 6) return done("The margins leave no room on this label.");
  // Bars and QR squares are whole printer dots wide, so none is rounded differently from its neighbour.
  const dot = 25.4 / (sheet.paper === "thermal" ? sheet.dpi : 600);
  const inDots = (mm: number) => Math.floor(mm / dot + 1e-6) * dot;

  // --- Codes ---
  let bars: { unit: number; width: number; path: string } | null = null;
  if (show.barcode) {
    if (!data.barcode) return done("No shop barcode yet. Create it from the item list.");
    const b = code128(data.barcode);
    // The white margin of the label is part of the quiet zone.
    const unit = Math.min(inDots(MAX_MODULE), inDots((iw + M) / (b.width + 2 * QUIET)));
    if (unit < MIN_MODULE) return done(`A label ${W} mm wide is too narrow for this barcode to scan. Use a wider label or smaller margins.`);
    bars = { unit, width: b.width * unit, path: barsPath(b, 1) };
  }
  const qr = show.qr ? labelQr(data.qr) : null;
  const numberSize = show.number ? Math.max(1.9, Math.min(2.6, H * 0.075)) * Math.min(1.2, design.textSize / 100) : 0;
  const underBars = show.number ? numberSize * 1.15 : 0;
  const minBars = Math.max(MIN_BARS, Math.min(9, ih * 0.27));
  const barsBlock = bars ? minBars + underBars : 0;
  const top = ih - barsBlock - (bars ? 0.8 : 0);

  let qrSize = 0;
  if (qr) {
    const modules = qr.size + 8;
    // As large as is useful, but it leaves the text at least 45% of the width.
    qrSize = inDots(Math.min(top + M, design.type === "qr" ? 34 : 24, iw * 0.55) / modules) * modules;
    if (qrSize / modules < MIN_QR_MODULE) return done("This label is too small for a QR code that scans. Use a larger label or leave out the barcode.");
  }
  const textW = iw - (qr ? qrSize - Math.min(M, 1.5) + 0.8 : 0);

  // --- Text ---
  const price = design.type === "price";
  const same = data.mrpPaise === data.pricePaise;
  const rows: Row[] = [];
  if (show.shopName && data.shopName) rows.push({ key: "shop", name: "shop name", size: 2.2, bold: true, text: data.shopName, drop: 6 });
  if (show.productName) rows.push({ key: "name", name: "product name", size: price ? 2.4 : 2.7, bold: true, text: data.productName, drop: 2, wrap: true });
  const meta = [show.article && data.articleNumber, show.brand && data.brand, show.sku && data.sku].filter(Boolean).join("  ·  ");
  if (meta) rows.push({ key: "meta", name: "article details", size: 2.1, bold: false, text: meta, drop: 4 });
  const system = data.sizeSystem === "free" || data.sizeSystem === "custom" ? "" : `${sizeSystemLabel(data.sizeSystem).replace(/ \(.*/, "")} `;
  const size = show.size ? (data.sizeSystem === "free" ? data.size : `Size ${system}${data.size}`) : "";
  if (size || (show.colour && data.colour)) rows.push({ key: "size", name: "size and colour", size: price ? 2.6 : 3.1, bold: true, text: size || data.colour, tail: size && show.colour ? data.colour : "", drop: 1 });
  const mrp = show.mrp ? `MRP ${rupees(data.mrpPaise)}` : "";
  const sell = show.price && !(same && mrp) ? rupees(data.pricePaise) : "";
  if (mrp || sell) rows.push({ key: "price", name: "price", size: price ? 5.2 : 3.2, bold: true, text: sell || mrp, tail: sell && mrp ? mrp : "", drop: 0 });
  if (design.footer) rows.push({ key: "footer", name: "footer", size: 1.9, bold: false, text: design.footer, drop: 5 });

  const scale = design.textSize / 100;
  const logoH = show.logo && hasLogo ? Math.min(5, ih * 0.18) : 0;
  if (logoH && rows[0]?.key !== "shop") rows.unshift({ key: "shop", name: "logo", size: 2.2, bold: true, text: "", drop: 6 });

  type Line = { row: Row; size: number; lines: string[]; h: number };
  const attempt = (list: Row[], k: number, nameLines: number): { lines: Line[]; h: number } => {
    const lines = list.map((row): Line => {
      const s = Math.max(MIN_TEXT, row.size * scale * k);
      const text = row.wrap ? wrap(row.text, textW, s, row.bold, nameLines) : [row.text];
      const h = Math.max(row.key === "shop" ? logoH * 1.08 : 0, text.length * s * LEADING);
      return { row, size: s, lines: text, h };
    });
    return { lines, h: lines.reduce((sum, l) => sum + l.h, 0) };
  };
  const fit = (list: Row[]) => {
    for (const [nameLines, floor] of [[2, 0.8], [1, 0.62]] as const) {
      for (let k = 1; k >= floor; k -= 0.04) {
        const a = attempt(list, k, nameLines);
        if (a.h <= top) return a;
      }
    }
    return null;
  };
  let kept = rows;
  let best = fit(kept);
  while (!best && kept.length) {
    const out = [...kept].sort((a, b) => b.drop - a.drop)[0];
    notes.push(`No room for the ${out.name}.`);
    kept = kept.filter((r) => r !== out);
    best = fit(kept);
  }

  const textH = best?.h ?? 0;
  // Spare height goes to taller bars first, then to white space around the text.
  // Beside a QR code the bars stay below its white border.
  const barsH = bars ? Math.min(ih - textH - underBars - (textH ? 0.8 : 0), Math.max(minBars, H * 0.42), qr ? Math.max(minBars, H - M - underBars - qrSize) : H) : 0;
  const spare = ih - textH - (bars ? barsH + underBars + (textH ? 0.8 : 0) : 0);
  const centred = !qr && design.type === "barcode";
  let y = M + (bars ? spare * 0.4 : Math.max(0, spare / 2));

  for (const l of best?.lines ?? []) {
    const { row, size: s } = l;
    let x = M;
    let room = textW;
    if (row.key === "shop" && logoH) {
      marks.push({ t: "logo", x: M, y, w: Math.min(textW, logoH * 3), h: logoH });
      x += Math.min(textW, logoH * 3) + 1;
      room = textW - (x - M);
    }
    const base = y + (l.h - l.lines.length * s * LEADING) / 2 + s * 0.95;
    if (row.tail) {
      // Main text keeps its place; what stands beside it is shortened.
      const main = cut(row.text, room, s, true);
      marks.push({ t: "text", x, y: base, size: s, bold: true, text: main, anchor: "start" });
      const used = textWidth(main, s, true) + s * 0.45;
      const small = Math.max(MIN_TEXT, s * (row.key === "price" ? 0.62 : 0.8));
      const tail = cut(row.tail, room - used, small, false);
      if (centred) {
        const shift = (iw - used - textWidth(tail, small, false)) / 2;
        (marks.at(-1) as Extract<Mark, { t: "text" }>).x += shift;
        x += shift;
      }
      // A price is never shown cut: it moves out instead.
      if (row.key === "price" && tail !== row.tail) notes.push("No room for the MRP beside the price.");
      else if (tail) marks.push({ t: "text", x: x + used, y: base, size: small, bold: false, text: tail, anchor: "start" });
      if (row.key === "size" && tail !== row.tail) notes.push("The colour is shortened.");
    } else {
      l.lines.forEach((text, i) => {
        const fitted = row.key === "price" ? text : cut(text, room, s, row.bold);
        const k = row.key === "price" ? Math.min(1, room / textWidth(text, s, true)) : 1;
        if (fitted) marks.push({ t: "text", x: centred ? W / 2 : x, y: base + i * s * LEADING, size: s * k, bold: row.bold, text: fitted, anchor: centred ? "middle" : "start" });
      });
      if (row.key === "name" && l.lines.at(-1)?.endsWith("…")) notes.push("The product name is shortened.");
    }
    y += l.h;
  }

  if (qr) {
    const unit = qrSize / (qr.size + 8);
    const right = W - M + Math.min(M, 1.5) - qrSize;
    const room = bars ? H - M - underBars - barsH : H;
    const at = Math.max(0, (room - qrSize) / 2);
    marks.push({ t: "path", role: "qr", d: qr.path, x: right + 4 * unit, y: at + 4 * unit, sx: unit, sy: unit });
  }
  if (bars) {
    const by = H - M - underBars - barsH;
    marks.push({ t: "path", role: "bars", d: bars.path, x: (W - bars.width) / 2, y: by, sx: bars.unit, sy: barsH });
    if (show.number) marks.push({ t: "text", x: W / 2, y: H - M - underBars + numberSize * 1.02, size: numberSize, bold: false, text: data.barcode, anchor: "middle" });
  }
  return done(marks.length ? null : "Choose something to show on the label.");
}

/** Top-left corner of label `index` (from 0) and its page, in mm. */
export function placeLabel(index: number, design: LabelDesign, sheet: LabelSheet, start = 1) {
  if (sheet.paper === "thermal") return { page: index, x: 0, y: 0 };
  const cell = index + start - 1;
  const perPage = sheet.columns * sheet.rows;
  const n = cell % perPage;
  return { page: Math.floor(cell / perPage), x: sheet.marginLeft + (n % sheet.columns) * (design.width + sheet.gapX), y: sheet.marginTop + Math.floor(n / sheet.columns) * (design.height + sheet.gapY) };
}
