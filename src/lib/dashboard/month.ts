import "server-only";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { roleSeesAllBranches } from "@/lib/rbac/permissions";
import { REPORTS } from "@/lib/reports/catalog";
import { expenseTotal } from "@/lib/reports/money";
import { reportScope, salesScope } from "@/lib/reports/scope";
import { cogsPaise, costKnown, grossProfitPaise, revenuePaise, tallyAll } from "@/lib/sales/tally";
import { StockCount } from "@/models/StockCount";
import { dashboardScope } from "./data";

/** This month so far, from the same calculations as the reports, and what the latest stock counts found. */
export async function monthOverview(ctx: WorkspaceContext) {
  const all = roleSeesAllBranches(ctx.role);
  const { branchIds } = dashboardScope(ctx);
  const s = await reportScope(ctx, REPORTS.find((r) => r.key === "profit")!, { period: "this_month", ...(all ? {} : { branch: branchIds[0] }) }, { skip: 0, limit: 1 });
  const money = can(ctx, "sales.profit") && can(ctx, "reports.all");
  const expenses = can(ctx, "expenses.view");
  const [t, spent, counts] = await Promise.all([
    money ? tallyAll(salesScope(s)) : null,
    expenses ? expenseTotal(s, s.period) : null,
    StockCount.find({ shopId: ctx.shop.id, branchId: { $in: s.branchIds }, status: { $in: ["submitted", "approved"] } }).select("number branchName status totals approvedAt submittedAt").sort({ updatedAt: -1 }).limit(8).lean(),
  ]);
  const profit = t && grossProfitPaise(t);
  return {
    money: t ? { revenue: revenuePaise(t), cost: costKnown(t) ? cogsPaise(t) : null, profit, missing: t.pairs - t.knownPairs } : null,
    expenses: spent ? { running: spent.operating, pending: spent.pending } : null,
    operating: t && spent ? (profit === null ? null : profit! - spent.operating) : null,
    counts: counts
      .filter((c) => (c.totals?.missing ?? 0) + (c.totals?.excess ?? 0) > 0)
      .slice(0, 4)
      .map((c) => ({ id: String(c._id), number: c.number, branch: c.branchName, waiting: c.status === "submitted", missing: c.totals?.missing ?? 0, excess: c.totals?.excess ?? 0 })),
  };
}
