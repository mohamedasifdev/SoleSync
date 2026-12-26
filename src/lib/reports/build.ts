import "server-only";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { reportDef, type ReportDef, type ReportKey } from "./catalog";
import { purchasesReport, suppliersReport } from "./buying";
import { expensesReport, gstReport, paymentsReport } from "./money";
import { branchesReport, customersReport, returnsReport, staffReport } from "./people";
import { rangeLabel } from "./period";
import { mySalesReport, overviewReport, profitReport, salesReport, type Body } from "./sales";
import { reportScope, type RawQuery, type ReportScope } from "./scope";
import { ageingReport, inventoryReport, movementsReport, productsReport } from "./stock";
import { totalsOf, type Cell, type Head, type Report, type Table } from "./types";

/**
 * The one way to run a report. The screen, exports, print view and saved
 * reports all come through here, so each checks the same permissions, reads
 * the same branches and shows the same figures.
 */

const BUILDERS: Record<ReportKey, (s: ReportScope) => Promise<Body>> = {
  overview: overviewReport,
  sales: salesReport,
  profit: profitReport,
  inventory: inventoryReport,
  products: productsReport,
  ageing: ageingReport,
  movements: movementsReport,
  purchases: purchasesReport,
  suppliers: suppliersReport,
  customers: customersReport,
  returns: returnsReport,
  expenses: expensesReport,
  payments: paymentsReport,
  gst: gstReport,
  branches: branchesReport,
  staff: staffReport,
  "my-sales": mySalesReport,
};

export const PAGE_ROWS = 50;
/** Beyond this a file is cut, and says so. A shorter period gives the rest. */
export const EXPORT_ROWS = 20_000;
const MAX_PAGE = 2_000;

export type Built = { def: ReportDef; scope: ReportScope; report: Report; head: Head; page: number; pages: number };

/** The report this member may open, or null when it does not exist or is not theirs. */
export function allowedReport(ctx: WorkspaceContext, key: string) {
  const def = reportDef(key);
  return def?.allowed((p) => can(ctx, p)) ? def : null;
}

export async function buildReport(ctx: WorkspaceContext, key: string, raw: RawQuery, mode: "screen" | "export"): Promise<Built | null> {
  const def = allowedReport(ctx, key);
  if (!def) return null;
  const asked = Math.floor(Number(Array.isArray(raw.page) ? raw.page[0] : raw.page));
  const page = mode === "screen" && asked > 1 ? Math.min(asked, MAX_PAGE) : 1;
  const size = mode === "screen" ? PAGE_ROWS : EXPORT_ROWS;
  const scope = await reportScope(ctx, def, raw, { skip: (page - 1) * size, limit: size });
  const body = await BUILDERS[def.key](scope);

  // Taking nothing away gives a negative zero, which would read as "−₹0".
  for (const m of body.metrics) if (m.value === 0) m.value = 0;
  for (const m of body.metrics) if (m.previous === 0) m.previous = 0;
  for (const t of body.tables) for (const row of t.rows) for (const k of Object.keys(row.cells)) if (row.cells[k] === 0) row.cells[k] = 0;

  let pages = 1;
  const tables = body.tables.map((t): Table => {
    // Totals cover every row, whatever page is shown.
    const totals = totalsOf(t);
    const total = t.total ?? t.rows.length;
    pages = Math.max(pages, Math.ceil(total / size));
    if (t.total !== undefined) return { ...t, totals, truncated: mode === "export" && total > t.rows.length };
    const rows = ordered(t, scope.filters.sort, scope.filters.dir);
    return { ...t, totals, total, sortable: t.rows.length > 2, rows: total > size ? rows.slice((page - 1) * size, page * size) : rows, truncated: t.truncated || (mode === "export" && total > size) };
  });
  if (scope.period.shortened) body.warnings.unshift("Reports cover up to three years at a time, so the start date was moved.");
  const view = def.views?.find((v) => v.value === scope.view);
  const dated = def.filters.includes("period");
  return {
    def,
    scope,
    page: Math.min(page, pages),
    pages,
    report: { key: def.key, title: view && def.views!.length > 1 ? `${def.title}: ${view.label.toLowerCase()}`.replace("b2b", "B2B").replace("b2c", "B2C").replace("hsn", "HSN") : def.title, ...body, tables },
    head: {
      shop: scope.shop.name,
      logoUrl: scope.shop.logoUrl,
      gstin: scope.shop.gstin,
      title: def.title + (view ? `: ${view.label}` : ""),
      period: dated ? rangeLabel(scope.period) : `As on ${rangeLabel({ from: scope.today, to: scope.today })}`,
      branch: scope.branchLabel,
      compared: scope.previous ? rangeLabel(scope.previous) : "",
      filters: scope.filterLabels,
      generated: new Date().toLocaleString("en-IN", { timeZone: scope.timeZone, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }),
    },
  };
}

/** Rows by one column, unknown values last. Lists read page by page keep their own order. */
function ordered(t: Table, sort: string | undefined, dir: string | undefined) {
  if (!sort || !t.columns.some((c) => c.key === sort)) return t.rows;
  const sign = dir === "asc" ? 1 : -1;
  const compare = (a: Cell, b: Cell) => (typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), "en", { numeric: true }));
  return [...t.rows].sort((a, b) => {
    const [x, y] = [a.cells[sort] ?? null, b.cells[sort] ?? null];
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return sign * compare(x, y);
  });
}
