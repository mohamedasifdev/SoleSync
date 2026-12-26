import "server-only";
import PDFDocument from "pdfkit";
import { Pen, finish, loadFonts } from "@/lib/receipts/pdf";
import { isNumber, show } from "./format";
import type { Head, Report, Table } from "./types";

/**
 * A report as an A4 landscape PDF, with the same pen and fonts as bills. Long
 * tables run over as many pages as they need, each with its column headings.
 */

const MM = 72 / 25.4;
const PAGE: [number, number] = [297 * MM, 210 * MM];
const EDGE = 12 * MM;
const WIDTH = PAGE[0] - 2 * EDGE;
const BOTTOM = PAGE[1] - 14 * MM;
const FOREST = "#0c3427";
const SOFT = "#3d4f47";
const RULE = "#b9c9c1";
const BAND = "#e6f4ec";
/** Rows of all tables together. A longer report belongs in Excel or CSV. */
export const PDF_ROWS = 3_000;

type Laid = { widths: number[]; size: number };

export async function reportPdf(report: Report, head: Head, logo: Buffer | null): Promise<Buffer> {
  const f = await loadFonts();
  const doc = new PDFDocument({ size: PAGE, margin: 0, bufferPages: true, font: f.L as unknown as string, info: { Title: `${head.title}, ${head.period}`, Author: head.shop, Creator: "SoleSync", Producer: "SoleSync" } });
  for (const [name, data] of Object.entries(f)) doc.registerFont(name, data);
  const p = new Pen(doc);
  const newPage = () => {
    doc.addPage({ size: PAGE, margin: 0 });
    p.y = EDGE;
  };
  const room = (h: number) => {
    if (p.y + h > BOTTOM) newPage();
  };

  // Heading: whose report, and exactly what it covers.
  const left = WIDTH * 0.55;
  let y = p.logo(logo, EDGE, EDGE, 45 * MM, 14 * MM, false);
  y = p.text(head.shop, EDGE, y, left, { size: 15, bold: true, color: FOREST });
  if (head.gstin) y = p.text(`GSTIN ${head.gstin}`, EDGE, y, left, { size: 8, color: SOFT });
  const right = EDGE + left + 6 * MM;
  const w = WIDTH - left - 6 * MM;
  let r = p.text(head.title, right, EDGE, w, { size: 13, bold: true }, "right");
  for (const t of [head.period, head.branch, head.compared && `Compared with ${head.compared}`, ...head.filters, `Made on ${head.generated}`]) if (t) r = p.text(t, right, r, w, { size: 8, color: SOFT }, "right");
  p.y = Math.max(y, r) + 3 * MM;
  p.rule(EDGE, p.y, WIDTH, 1, FOREST);
  p.y += 5 * MM;

  if (report.metrics.length) {
    const per = 6;
    const cell = WIDTH / per;
    for (let i = 0; i < report.metrics.length; i += per) {
      room(15 * MM);
      report.metrics.slice(i, i + per).forEach((m, c) => {
        const x = EDGE + c * cell;
        const top = p.text(m.label, x, p.y, cell - 3 * MM, { size: 7, color: SOFT });
        const value = p.text(show(m.value, m.type), x, top + 1, cell - 3 * MM, { size: 11, bold: true });
        if (m.previous !== undefined && m.previous !== null) p.text(`before: ${show(m.previous, m.type)}`, x, value, cell - 3 * MM, { size: 6.5, color: SOFT });
      });
      p.y += 16 * MM;
    }
  }

  const notes = (title: string, list: string[]) => {
    if (!list.length) return;
    room(14 * MM);
    p.y = p.text(title, EDGE, p.y, WIDTH, { size: 9, bold: true }) + 1;
    for (const n of list) {
      room(p.heightOf(n, WIDTH, { size: 7.5 }));
      p.y = p.text(n, EDGE, p.y, WIDTH, { size: 7.5, color: SOFT }) + 1.5;
    }
    p.y += 3 * MM;
  };
  notes("Please note", report.warnings);

  let left_ = PDF_ROWS;
  for (const t of report.tables) {
    const rows = t.rows.slice(0, left_);
    left_ -= rows.length;
    drawTable(p, t, rows, room, newPage);
    const total = t.total ?? t.rows.length;
    if (rows.length < total) p.y = p.text(`This PDF holds the first ${rows.length.toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")} rows. Use Excel or CSV for all of them, or choose a shorter period.`, EDGE, p.y, WIDTH, { size: 8, bold: true }) + 3 * MM;
  }
  notes("How to read this", report.notes);

  const { start, count } = doc.bufferedPageRange();
  for (let i = start; i < start + count; i++) {
    doc.switchToPage(i);
    p.rule(EDGE, PAGE[1] - 10 * MM, WIDTH, 0.5, RULE);
    p.text(`${head.shop}, ${head.title}, ${head.period}`, EDGE, PAGE[1] - 9 * MM, WIDTH * 0.6, { size: 6.5, color: SOFT });
    p.text(`Powered by SoleSync, page ${i + 1} of ${count}`, EDGE + WIDTH * 0.6, PAGE[1] - 9 * MM, WIDTH * 0.4, { size: 6.5, color: SOFT }, "right");
  }
  return finish(doc);
}

const PAD = 1.6 * MM;

/** Column widths and a text size at which every figure fits on one line. */
function layout(p: Pen, t: Table, rows: Table["rows"]): Laid {
  const sample = rows.length > 400 ? rows.filter((_, i) => i % Math.ceil(rows.length / 400) === 0) : rows;
  for (let size = 8; ; size -= 0.5) {
    const least = t.columns.map((c) => {
      const texts = [...sample.map((r) => show(r.cells[c.key], c.type)), ...(t.totals ? [show(t.totals[c.key], c.type)] : [])];
      const body = Math.max(0, ...texts.map((x) => p.width(x, { size, bold: true })));
      const words = Math.max(...c.label.split(" ").map((x) => p.width(x, { size: size - 0.5, bold: true })));
      // Figures, dates and codes keep to one line; words may wrap.
      return { min: Math.max(words, c.type === "text" ? Math.min(body, 20 * MM) : Math.min(body, 40 * MM)) + 2 * PAD, want: Math.max(words, Math.min(body, 70 * MM)) + 2 * PAD };
    });
    const min = least.reduce((n, x) => n + x.min, 0);
    if (min > WIDTH && size > 4.5) continue;
    const want = least.reduce((n, x) => n + x.want, 0);
    const k = min > WIDTH ? WIDTH / min : 1;
    const spare = Math.max(0, WIDTH - min);
    const need = Math.max(1, want - min);
    // What is left over goes to the columns that asked for more, then to all.
    const widths = least.map((x) => (min > WIDTH ? x.min * k : x.min + (x.want - x.min) * Math.min(1, spare / need)));
    const rest = WIDTH - widths.reduce((n, x) => n + x, 0);
    return { size, widths: widths.map((x) => x + Math.min(rest / widths.length, 12 * MM)) };
  }
}

function drawTable(p: Pen, t: Table, rows: Table["rows"], room: (h: number) => void, newPage: () => void) {
  room(24 * MM);
  p.y = p.text(t.title, EDGE, p.y, WIDTH, { size: 10.5, bold: true, color: FOREST });
  if (t.note) p.y = p.text(t.note, EDGE, p.y, WIDTH, { size: 7.5, color: SOFT });
  p.y += 1.5 * MM;
  if (!rows.length) {
    p.y = p.text(t.empty ?? "Nothing to show.", EDGE, p.y, WIDTH, { size: 8, color: SOFT }) + 5 * MM;
    return;
  }
  const { widths, size } = layout(p, t, rows);
  const total = widths.reduce((n, x) => n + x, 0);
  const tall = (texts: string[], s: { size: number; bold?: boolean }) => Math.max(...texts.map((x, i) => p.heightOf(x, widths[i] - 2 * PAD, s))) + 1.6 * MM;
  const draw = (texts: string[], s: { size: number; bold?: boolean; color?: string }) => {
    let x = EDGE;
    texts.forEach((v, i) => {
      if (v) p.text(v, x + PAD, p.y + 0.7 * MM, widths[i] - 2 * PAD, s, isNumber(t.columns[i].type) ? "right" : "left");
      x += widths[i];
    });
  };
  const heading = () => {
    const labels = t.columns.map((c) => c.label);
    const s = { size: size - 0.5, bold: true, color: FOREST };
    const h = tall(labels, s);
    p.doc.rect(EDGE, p.y, total, h).fill(BAND);
    draw(labels, s);
    p.y += h;
  };
  heading();
  for (const r of rows) {
    const texts = t.columns.map((c) => show(r.cells[c.key], c.type));
    const h = tall(texts, { size });
    if (p.y + h > BOTTOM) {
      newPage();
      heading();
    }
    draw(texts, { size });
    p.y += h;
    p.rule(EDGE, p.y, total, 0.35, RULE);
  }
  if (t.totals) {
    const texts = t.columns.map((c, i) => (i === 0 ? "Total" : t.totals![c.key] === undefined ? "" : show(t.totals![c.key], c.type)));
    const h = tall(texts, { size, bold: true });
    if (p.y + h > BOTTOM) {
      newPage();
      heading();
    }
    p.rule(EDGE, p.y, total, 1, FOREST);
    draw(texts, { size, bold: true });
    p.y += h;
  }
  p.y += 6 * MM;
}
