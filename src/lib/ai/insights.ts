import "server-only";
import { offlineSettings } from "@/lib/offline/settings";
import { addDays, formatDate } from "@/lib/purchases/constants";
import { show } from "@/lib/reports/format";
import { allowedReport } from "@/lib/reports/build";
import type { RawQuery } from "@/lib/reports/scope";
import type { Row, Table } from "@/lib/reports/types";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { clean, clockOf, offlineWaiting, runReport } from "./tools/common";
import type { Insight } from "./types";

/**
 * What deserves attention, found by fixed rules over the shop's own reports.
 * No model takes part and nothing is predicted: each entry says which records
 * it comes from, for which days, and what it cannot know. A rule whose report
 * the member may not open is not run at all.
 */

const LOOK_BACK = 30;
/** Limits of the rules. */
const RULES = { coverDays: 14, minSold: 3, dyeStock: 10, dyeThrough: 10, dueDays: 7, minReturned: 5, returnTimes: 1.5, costRise: 15 };
const list = (names: string[], n = 3) => names.slice(0, n).map(clean).join(", ") + (names.length > n ? ` and ${names.length - n} more` : "");
const num = (r: Row, k: string) => Number(r.cells[k] ?? 0);
const text = (r: Row, k: string) => String(r.cells[k] ?? "");

type Found = { insights: Insight[]; checked: string };
type Rule = { needs: (ctx: WorkspaceContext) => boolean; checked: string; run: (ctx: WorkspaceContext, branch: string | undefined) => Promise<Insight[]> };

async function read(ctx: WorkspaceContext, key: string, q: RawQuery, branch: string | undefined) {
  const { built, block } = await runReport(ctx, key, { ...q, ...(branch ? { branch } : {}) }, { table: false, chart: false });
  const at = (id: string): Table | undefined => built.report.tables.find((t) => t.id === id);
  return { built, rows: (id: string) => at(id)?.rows ?? [], metric: (k: string) => built.report.metrics.find((m) => m.key === k), href: block.href ?? "", period: block.period };
}
const report = (key: string) => (ctx: WorkspaceContext) => Boolean(allowedReport(ctx, key));

const RULE_LIST: Rule[] = [
  {
    needs: report("ageing"),
    checked: "Fast sellers and unsold stock",
    run: async (ctx, branch) => {
      const r = await read(ctx, "ageing", { view: "speed", days: String(LOOK_BACK) }, branch);
      const rows = r.rows("speed");
      const out: Insight[] = [];
      const days = (x: Row) => Math.floor(num(x, "stock") / (num(x, "sold") / LOOK_BACK));
      const short = rows.filter((x) => num(x, "sold") >= RULES.minSold && num(x, "stock") > 0 && days(x) < RULES.coverDays).sort((a, b) => days(a) - days(b));
      if (short.length)
        out.push({
          key: "cover", tone: "act", title: short.length === 1 ? `${clean(text(short[0], "name"))} may run out soon` : `${short.length} products may run out within two weeks`,
          data: short.slice(0, 3).map((x) => `${clean(text(x, "name"))}: ${num(x, "sold")} sold, ${num(x, "stock")} left, about ${days(x)} days`).join("; "),
          period: `Sales of the last ${LOOK_BACK} days, stock now`, why: `At the pace of the last ${LOOK_BACK} days the stock lasts less than ${RULES.coverDays} days.`,
          action: "Check the missing sizes and order again, or move pairs from another branch.", limits: "Simple arithmetic, not a forecast. It does not know about festivals, offers or goods already ordered.", href: r.href, linkLabel: "See fast sellers",
        });
      const still = rows.filter((x) => ["Not moving", "Never sold", "Dead stock"].includes(text(x, "speed")));
      if (still.length) {
        const value = still.reduce((n, x) => n + num(x, "value"), 0);
        out.push({
          key: "unsold", tone: "watch", title: `${still.length} ${still.length === 1 ? "product is" : "products are"} in stock and not selling`,
          data: `${still.reduce((n, x) => n + num(x, "stock"), 0)} pairs: ${list(still.sort((a, b) => num(b, "stock") - num(a, "stock")).map((x) => text(x, "name")))}${can(ctx, "inventory.costs") && value ? `. Worth ${show(value, "money")} at the last recorded cost` : ""}`,
          period: "Stock now", why: `No sale for ${r.built.scope.settings.idleDays} days or more, or none since they arrived.`,
          action: "Move them to the front, try another branch, or plan a discount.", limits: "Pairs that arrived recently and products that sold at this time last year are left out. A product is judged on all its sizes together.", href: r.href, linkLabel: "See unsold stock",
        });
      }
      return out;
    },
  },
  {
    needs: report("products"),
    checked: "Size and colour demand",
    run: async (ctx, branch) => {
      const [sizes, colours] = await Promise.all([read(ctx, "products", { view: "sizes", period: "last_30" }, branch), read(ctx, "products", { view: "colours", period: "last_30" }, branch)]);
      const out: Insight[] = [];
      const short = sizes.rows("short");
      if (short.length)
        out.push({
          key: "sizes", tone: "act", title: `${list(short.map((x) => text(x, "name")))} ${short.length === 1 ? "is" : "are"} selling out`,
          data: short.slice(0, 3).map((x) => `${text(x, "name")}: ${num(x, "net")} sold, ${num(x, "stock")} left`).join("; "),
          period: sizes.period, why: "At least 3 pairs were sold, and less than two weeks of stock is left at that pace.", action: "Order these sizes first.", limits: "All products of a size are counted together, so one style may still have plenty.", href: sizes.href, linkLabel: "See size demand",
        });
      const quiet = colours.rows("demand").filter((x) => num(x, "stock") >= RULES.dyeStock && num(x, "through") < RULES.dyeThrough).sort((a, b) => num(b, "stock") - num(a, "stock"));
      if (quiet.length)
        out.push({
          key: "colours", tone: "watch", title: `${list(quiet.map((x) => text(x, "name")))}: much stock, few sales`,
          data: quiet.slice(0, 3).map((x) => `${clean(text(x, "name"))}: ${num(x, "stock")} in stock, ${show(num(x, "through"), "pct")} sell-through`).join("; "),
          period: colours.period, why: `At least ${RULES.dyeStock} pairs are in stock, and under ${RULES.dyeThrough}% of what was there has sold.`, action: "Order less of these colours for now, or show them more.", limits: "New arrivals are included, and may simply need time.", href: colours.href, linkLabel: "See colour demand",
        });
      return out;
    },
  },
  {
    needs: report("inventory"),
    checked: "Low and finished sizes",
    run: async (ctx, branch) => {
      const r = await read(ctx, "inventory", { view: "low" }, branch);
      const [low, out] = [r.metric("low")?.value ?? 0, r.metric("out")?.value ?? 0];
      if (!low && !out) return [];
      return [{
        key: "low", tone: "act", title: [low && `${low} ${low === 1 ? "size" : "sizes"} running low`, out && `${out} sold out`].filter(Boolean).join(" and "), data: `${low} at or below the alert level, ${out} with no pair left`, period: "Stock now",
        why: "Each size and colour at a branch is compared with its own low stock alert.", action: "Go through the list and order or transfer what still sells.", limits: "A size that will not be sold again also counts as sold out until it is made inactive.", href: r.href, linkLabel: "See low stock",
      }];
    },
  },
  {
    needs: report("suppliers"),
    checked: "Supplier payments",
    run: async (ctx) => {
      const r = await read(ctx, "suppliers", { view: "ageing" }, undefined);
      const overdue = r.metric("overdue")?.value ?? 0;
      const until = addDays(r.built.scope.today, RULES.dueDays);
      const soon = r.rows("ageing").filter((x) => x.cells.next && text(x, "next") <= until);
      const out: Insight[] = [];
      if (overdue > 0) {
        const late = r.rows("ageing").filter((x) => ["d30", "d60", "d90", "over"].some((k) => num(x, k) > 0));
        out.push({ key: "overdue", tone: "act", title: `${show(overdue, "money")} to suppliers is overdue`, data: `Unpaid invoices past their due date: ${list(late.map((x) => text(x, "name")))}`, period: "Now", why: "The due date on these invoices has passed.", action: "Pay them or agree a new date, then record the payment.", limits: "Invoices without a due date are not counted as late. A payment not yet recorded still shows as owed.", href: r.href, linkLabel: "See supplier balances" });
      }
      if (soon.length)
        out.push({ key: "due", tone: "watch", title: `${soon.length} supplier ${soon.length === 1 ? "payment falls" : "payments fall"} due within ${RULES.dueDays} days`, data: soon.slice(0, 3).map((x) => `${clean(text(x, "name"))}: next due ${formatDate(text(x, "next"))}`).join("; "), period: `Until ${formatDate(until)}`, why: "The next due date of an unpaid invoice is close.", action: "Set the money aside.", limits: "Uses the due dates typed on the invoices.", href: r.href, linkLabel: "See supplier balances" });
      return out;
    },
  },
  {
    needs: (ctx) => report("branches")(ctx) && ctx.branches.length > 1,
    checked: "Return rates of branches",
    run: async (ctx) => {
      const r = await read(ctx, "branches", { view: "compare", period: "last_30", compare: "none" }, undefined);
      const rows = r.rows("branches");
      const sold = rows.reduce((n, x) => n + num(x, "pairs"), 0);
      const back = (x: Row) => (num(x, "rate") * num(x, "pairs")) / 100;
      const all = sold ? (rows.reduce((n, x) => n + back(x), 0) / sold) * 100 : 0;
      return rows
        .filter((x) => Math.round(back(x)) >= RULES.minReturned && num(x, "rate") >= all * RULES.returnTimes)
        .map((x): Insight => ({
          key: `returns-${x.key}`, tone: "watch", title: `${clean(text(x, "name"))} has more returns than your other branches`, data: `${show(num(x, "rate"), "pct")} of pairs sold came back, against ${show(Math.round(all * 100) / 100, "pct")} over all branches`, period: r.period,
          why: `The rate is at least ${RULES.returnTimes} times the average, with ${RULES.minReturned} or more pairs returned.`, action: "Look at the return reasons there: a size that runs small, a faulty batch, or how sizes are measured.", limits: "Some pairs were bought before this period. A few returns can move a small branch's rate a lot.", href: `/w/${ctx.shop.slug}/reports/returns?period=last_30&branch=${x.key}`, linkLabel: "See its returns",
        }));
    },
  },
  {
    needs: report("expenses"),
    checked: "Running costs",
    run: async (ctx, branch) => {
      const r = await read(ctx, "expenses", { view: "category", period: "this_month" }, branch);
      const m = r.metric("operating") ?? r.metric("running") ?? r.metric("opex");
      if (!m || !m.value || !m.previous) return [];
      const up = ((m.value - m.previous) / m.previous) * 100;
      if (up < RULES.costRise) return [];
      const top = r.rows("expenses").sort((a, b) => num(b, "running") - num(a, "running"))[0];
      return [{ key: "costs", tone: "watch", title: `Running costs are up ${Math.round(up)}% this month`, data: `${show(m.value, "money")} against ${show(m.previous, "money")} in the same days of last month${top ? `. Biggest: ${clean(text(top, "name"))}, ${show(num(top, "running"), "money")}` : ""}`, period: r.period, why: `The rise is ${RULES.costRise}% or more.`, action: "Open the categories and look for what is new.", limits: "Only approved expenses with a date in this period. A rent or salary entered on another day than last month can cause this alone.", href: r.href, linkLabel: "See expenses" }];
    },
  },
  {
    needs: (ctx) => can(ctx, "offline.review"),
    checked: "Offline bills",
    run: async (ctx, branch) => {
      if (!(await offlineSettings(ctx.shop.id)).enabled) return [];
      const w = await offlineWaiting(ctx, undefined, branch);
      if (!w.bills) return [];
      return [{ key: "offline", tone: "act", title: `${w.bills} offline ${w.bills === 1 ? "bill waits" : "bills wait"} for a decision`, data: `${w.pairs} pairs, ${show(w.paise, "money")}`, period: "Now", why: "These bills reached SoleSync but could not be recorded by themselves.", action: "Open them, correct the stock or price, and decide.", limits: "They are not in sales, stock or profit yet. Bills still on a counter that has not connected cannot be seen here.", href: `/w/${ctx.shop.slug}/offline/review`, linkLabel: "Review offline bills" }];
    },
  },
];

/** branchId: one of the member's own branches. A rule that fails is left out and logged; the others still answer. */
export async function findInsights(ctx: WorkspaceContext, branchId?: string): Promise<{ items: Insight[]; checked: string[]; asOf: string }> {
  const branch = ctx.branches.some((b) => b.id === branchId) ? branchId : undefined;
  const results = await Promise.all(
    RULE_LIST.filter((r) => r.needs(ctx)).map(async (r): Promise<Found | null> => {
      try {
        return { insights: await r.run(ctx, branch), checked: r.checked };
      } catch (error) {
        console.error("[assistant] insight rule failed:", r.checked, (error as Error).message);
        return null;
      }
    }),
  );
  const found = results.filter((r) => r !== null);
  const items = found.flatMap((r) => r.insights).sort((a, b) => Number(b.tone === "act") - Number(a.tone === "act"));
  return { items, checked: found.map((r) => r.checked), asOf: await clockOf(ctx) };
}
