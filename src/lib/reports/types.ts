/**
 * One description of a report, drawn by the screen, the print view, PDF, Excel
 * and CSV alike, so they can never show different numbers. Money is integer
 * paise, percentages are whole numbers with decimals (12.5 means 12.5%), and
 * null means "not known", never zero. Pure types, safe on the client.
 */

export type CellType = "text" | "code" | "money" | "int" | "decimal" | "pct" | "date";
export type Cell = string | number | null;
export type Column = { key: string; label: string; type: CellType; /** Totalled at the foot. */ sum?: boolean };
export type Row = { key: string; cells: Record<string, Cell>; href?: string; image?: string | null };

export type Metric = {
  key: string;
  label: string;
  type: Exclude<CellType, "text" | "code">;
  value: number | null;
  /** The same figure for the compared period. */
  previous?: number | null;
  /** How the figure is worked out, in one plain sentence. */
  help: string;
  /** Whether a higher figure is good news; left out where neither direction is. */
  better?: "up" | "down";
  href?: string;
};

export type Table = {
  id: string;
  title: string;
  /** What the table covers, under its heading. */
  note?: string;
  columns: Column[];
  rows: Row[];
  /** All matching records, when `rows` is only a page of them. */
  total?: number;
  /** Totals over every matching record. Worked out from the rows when left out. */
  totals?: Record<string, Cell> | null;
  empty?: string;
  /** Rows cut from an export or list that is too long. */
  truncated?: boolean;
  /** Every row is known, so the table can be sorted by a column. */
  sortable?: boolean;
};

export type Series = { name: string; values: (number | null)[]; /** Drawn quietly behind the others. */ previous?: boolean };
export type Chart = { id: string; title: string; note?: string; wide?: boolean } & (
  | { kind: "line" | "columns"; type: "money" | "int" | "pct"; labels: string[]; ticks: string[]; series: Series[]; /** The likely range around an expected value, shaded behind the lines. */ band?: { name: string; low: (number | null)[]; high: (number | null)[] } }
  | { kind: "bars"; type: "money" | "int" | "pct"; items: { label: string; sub?: string; value: number; href?: string }[] }
  | { kind: "share"; type: "money" | "int"; items: { label: string; value: number }[] }
  | { kind: "heatmap"; type: "money" | "int" | "pct"; rows: string[]; columns: string[]; values: (number | null)[][]; rowName: string; columnName: string }
);

export type Report = {
  key: string;
  title: string;
  metrics: Metric[];
  charts: Chart[];
  tables: Table[];
  /** Limits of the data a reader has to know: missing costs, small samples. */
  warnings: string[];
  /** How the figures are worked out. */
  notes: string[];
};

export type Head = {
  shop: string;
  logoUrl: string | null;
  gstin: string;
  title: string;
  period: string;
  branch: string;
  compared: string;
  filters: string[];
  generated: string;
};

export const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 10_000) / 100 : null);
export const average = (total: number, n: number) => (n ? Math.round(total / n) : null);
export const round2 = (n: number) => Math.round(n * 100) / 100;

/** Column totals: the given ones, or the sum of the rows. */
export function totalsOf(t: Table): Record<string, Cell> | null {
  if (t.totals !== undefined) return t.totals;
  const sums = t.columns.filter((c) => c.sum);
  if (!sums.length || t.rows.length < 2) return null;
  return Object.fromEntries(sums.map((c) => [c.key, t.rows.reduce((s, r) => s + (Number(r.cells[c.key]) || 0), 0)]));
}
