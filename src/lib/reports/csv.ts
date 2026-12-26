import { rupees, toCsv } from "@/lib/inventory/csv";
import type { Cell, CellType, Head, Report } from "./types";

/**
 * One CSV file: a few lines about the report, the summary, then each table
 * under its own heading. Amounts are plain rupee numbers and dates are
 * YYYY-MM-DD, so any program can read them. Codes with leading zeros are
 * written so that a spreadsheet keeps them as text.
 */
const value = (v: Cell | undefined, type: CellType): string | number | null => {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return type === "money" ? rupees(v) : v;
  // Excel would turn 0012 into 12; a leading apostrophe keeps it as it is.
  return type === "code" && (/^0\d+$/.test(v) || /^\d{12,}$/.test(v)) ? `'${v}` : v;
};

export function reportCsv(report: Report, head: Head): string {
  const rows: (string | number | null)[][] = [
    [head.title],
    ["Period", head.period],
    ["Branch", head.branch],
    ...(head.compared ? [["Compared with", head.compared]] : []),
    ...head.filters.map((f) => ["Filter", f]),
    ["Made on", head.generated],
  ];
  if (report.metrics.length) {
    const compared = report.metrics.some((m) => m.previous !== undefined);
    rows.push([], ["Summary", "Amount", ...(compared ? ["Previous period"] : [])]);
    for (const m of report.metrics) rows.push([m.label, value(m.value, m.type), ...(compared ? [value(m.previous, m.type)] : [])]);
  }
  for (const t of report.tables) {
    rows.push([], [t.title], t.columns.map((c) => (c.type === "money" ? `${c.label} (₹)` : c.type === "pct" ? `${c.label} (%)`.replace("% (%)", "(%)") : c.label)));
    for (const r of t.rows) rows.push(t.columns.map((c) => value(r.cells[c.key], c.type)));
    if (!t.rows.length) rows.push([t.empty ?? "Nothing to show."]);
    if (t.totals) rows.push(t.columns.map((c, i) => (i === 0 ? "Total" : value(t.totals![c.key], c.type))));
    if (t.truncated) rows.push([`Cut after ${t.rows.length} of ${t.total ?? t.rows.length} rows. Choose a shorter period for the rest.`]);
  }
  for (const [title, list] of [["Please note", report.warnings], ["How to read this", report.notes]] as const) if (list.length) rows.push([], [title], ...list.map((n) => [n]));
  rows.push([], ["Powered by SoleSync"]);
  return toCsv([head.shop], rows);
}
