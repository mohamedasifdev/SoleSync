import "server-only";
import { Types } from "mongoose";
import { shopTimeZone } from "@/lib/dashboard/data";
import { SIZE_SYSTEMS } from "@/lib/inventory/constants";
import { todayIn } from "@/lib/purchases/constants";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { roleSeesAllBranches } from "@/lib/rbac/permissions";
import type { SalesScope } from "@/lib/sales/tally";
import { Brand } from "@/models/Brand";
import { Category } from "@/models/Category";
import { Customer } from "@/models/Customer";
import { Product } from "@/models/Product";
import { Sale } from "@/models/Sales";
import { Shop } from "@/models/Shop";
import { Supplier } from "@/models/Supplier";
import { HEATMAP_METRICS, viewsFor, type ReportDef } from "./catalog";
import { GRAINS, grainFor, isDay, isPeriod, previousPeriod, rangeLabel, resolvePeriod, type Grain, type Period, type Range } from "./period";
import { analyticsOf, type AnalyticsSettings } from "./settings";

/**
 * Turns the filters in a URL into what a report may read. Anything unknown or
 * not allowed falls back to the default, so a hand-edited address or an old
 * saved report never reaches another shop, branch or view.
 */

export type RawQuery = Record<string, string | string[] | undefined>;
export const oid = (id: string) => new Types.ObjectId(id);
const isId = (v: string) => /^[a-f0-9]{24}$/i.test(v);

/** Filters that may be saved or carried in a link, in this order. */
export const QUERY_KEYS = ["period", "from", "to", "compare", "branch", "view", "grain", "category", "brand", "q", "product", "size", "colour", "cashier", "customer", "hour", "supplier", "metric", "system", "days", "sort", "dir"] as const;
export type Filters = Partial<Record<(typeof QUERY_KEYS)[number], string>>;

export function cleanQuery(raw: RawQuery): Filters {
  const out: Filters = {};
  for (const k of QUERY_KEYS) {
    const v = raw[k];
    const s = (Array.isArray(v) ? v[0] : v)?.trim().slice(0, 80);
    if (s) out[k] = s;
  }
  return out;
}

export type Picked = { name: "product" | "size" | "colour" | "hour" | "cashier" | "customer"; label: string };

export type ReportScope = {
  ctx: WorkspaceContext;
  def: ReportDef;
  filters: Filters;
  view: string;
  period: Period;
  /** null when no comparison was asked for. */
  previous: Range | null;
  grain: Grain;
  today: string;
  timeZone: string;
  branchIds: Types.ObjectId[];
  branches: { id: string; name: string }[];
  /** The one chosen branch, or null for all of the member's. */
  branch: { id: string; name: string } | null;
  /** Every branch of the shop is included: figures without a branch (supplier payments) can be shown. */
  wholeShop: boolean;
  branchLabel: string;
  /** Products picked by the category, brand and search filters; null for all. */
  products: Types.ObjectId[] | null;
  filterLabels: string[];
  /** Filters that came from a link in a report, which the page shows with a way to remove them. */
  picked: Picked[];
  days: number;
  metric: string;
  system: string;
  settings: AnalyticsSettings;
  costs: boolean;
  profit: boolean;
  shop: { name: string; gstin: string; gstStatus: string; logoUrl: string | null };
  /** Records wanted from a long list. */
  skip: number;
  limit: number;
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function reportScope(ctx: WorkspaceContext, def: ReportDef, raw: RawQuery, page: { skip: number; limit: number }): Promise<ReportScope> {
  const f = cleanQuery(raw);
  const has = new Set(def.filters);
  const [timeZone, shop] = await Promise.all([shopTimeZone(ctx), Shop.findById(ctx.shop.id).select("business analytics").lean()]);
  const today = todayIn(timeZone);
  const settings = analyticsOf(shop?.analytics);

  // A named period wins over dates left in the address from before.
  const dated = isDay(f.from) || isDay(f.to);
  const key = isPeriod(f.period) && f.period !== "custom" ? f.period : dated ? "custom" : "this_month";
  const period = resolvePeriod(key, today, f);
  const views = viewsFor(def, (p) => can(ctx, p));
  const view = views.find((v) => v.value === f.view)?.value ?? views[0]?.value ?? "";
  const branches = ctx.branches.map((b) => ({ id: b.id, name: b.name }));
  const branch = has.has("branch") ? (branches.find((b) => b.id === f.branch) ?? null) : null;
  const wholeShop = roleSeesAllBranches(ctx.role) && !branch;
  const grain = GRAINS.find((g) => g.value === f.grain)?.value ?? grainFor(period);
  const asked = Number(f.days);
  const days = Number.isInteger(asked) && asked >= 7 && asked <= 1095 ? asked : 30;

  const filterLabels: string[] = [];
  const picked: Picked[] = [];
  const pick = (name: Picked["name"], label: string) => {
    filterLabels.push(label);
    picked.push({ name, label });
  };
  let products: Types.ObjectId[] | null = null;
  if (has.has("product")) {
    const and: Record<string, unknown>[] = [];
    const [category, brand] = await Promise.all([
      f.category && isId(f.category) ? Category.findOne({ _id: oid(f.category), shopId: ctx.shop.id }).select("name").lean() : null,
      f.brand && isId(f.brand) ? Brand.findOne({ _id: oid(f.brand), shopId: ctx.shop.id }).select("name").lean() : null,
    ]);
    if (category) {
      and.push({ $or: [{ categoryId: category._id }, { subcategoryId: category._id }] });
      filterLabels.push(`Category: ${category.name}`);
    }
    if (brand) {
      and.push({ brandId: brand._id });
      filterLabels.push(`Brand: ${brand.name}`);
    }
    if (f.product && isId(f.product)) {
      const one = await Product.findOne({ _id: oid(f.product), shopId: ctx.shop.id }).select("name articleNumber").lean();
      if (one) {
        and.push({ _id: one._id });
        pick("product", `Product: ${one.name}, ${one.articleNumber}`);
      }
    }
    if (f.q) {
      and.push({ searchText: new RegExp(escape(f.q.toLowerCase())) });
      filterLabels.push(`Search: ${f.q}`);
    }
    if (and.length) products = (await Product.find({ shopId: ctx.shop.id, $and: and }).select("_id").lean()).map((p) => p._id);
    if (f.size) pick("size", `Size: ${sizeName(f.size)}`);
    if (f.colour) pick("colour", `Colour: ${f.colour}`);
  }
  if (has.has("supplier") && f.supplier && isId(f.supplier)) {
    const s = await Supplier.findOne({ _id: oid(f.supplier), shopId: ctx.shop.id }).select("name").lean();
    if (s) filterLabels.push(`Supplier: ${s.name}`);
  }
  if (f.hour && /^\d{1,2}$/.test(f.hour) && view === "bills") pick("hour", `Billed between ${Number(f.hour)}:00 and ${Number(f.hour) + 1}:00`);
  if (f.cashier && isId(f.cashier)) pick("cashier", `Cashier: ${(await Sale.findOne({ shopId: ctx.shop.id, cashierId: oid(f.cashier) }).sort({ createdAt: -1 }).select("cashierName").lean())?.cashierName ?? "not found"}`);
  if (f.customer === "walk-in") pick("customer", "Walk-in customers");
  else if (f.customer && isId(f.customer)) pick("customer", `Customer: ${(await Customer.findOne({ shopId: ctx.shop.id, _id: oid(f.customer) }).select("name").lean())?.name ?? "not found"}`);

  return {
    ctx,
    def,
    filters: f,
    view,
    period,
    previous: has.has("compare") && f.compare !== "none" ? previousPeriod(period) : null,
    grain,
    today,
    timeZone,
    branches,
    branch,
    branchIds: branch ? [oid(branch.id)] : branches.map((b) => oid(b.id)),
    wholeShop,
    branchLabel: branch ? branch.name : roleSeesAllBranches(ctx.role) ? "All branches" : branches.length === 1 ? branches[0].name : branches.length ? "Your branches" : "No branch assigned",
    products,
    filterLabels,
    picked,
    days,
    metric: HEATMAP_METRICS.find((m) => m.value === f.metric)?.value ?? "pairs",
    system: SIZE_SYSTEMS.find((s) => s.value === f.system)?.value ?? "",
    settings,
    costs: can(ctx, "inventory.costs"),
    profit: can(ctx, "sales.profit"),
    shop: { name: ctx.shop.displayName, gstin: shop?.business?.gstin ?? "", gstStatus: shop?.business?.gstStatus ?? "unregistered", logoUrl: ctx.shop.logoUrl },
    ...page,
  };
}

/** "uk|8" as "UK 8". Sizes of different systems are never put together. */
export function sizeName(key: string) {
  const [system, size] = key.split("|");
  if (size === undefined) return key;
  const label = SIZE_SYSTEMS.find((s) => s.value === system)?.label ?? system;
  return system === "free" ? size : `${label} ${size}`;
}

/** The scope for bills and returns in a period, with the drill-down filters of the URL. */
export function salesScope(s: ReportScope, range: Range = s.period): SalesScope {
  const f = s.filters;
  const line: Record<string, unknown> = {};
  const bill: Record<string, unknown> = {};
  if (s.def.filters.includes("product")) {
    if (f.size?.includes("|")) {
      const [system, size] = f.size.split("|");
      Object.assign(line, { "lines.sizeSystem": system, "lines.size": size });
    }
    if (f.colour) line["lines.colour"] = new RegExp(`^${escape(f.colour)}$`, "i");
  }
  if (f.cashier && isId(f.cashier)) bill.cashierId = oid(f.cashier);
  if (f.customer === "walk-in") bill.customerId = null;
  else if (f.customer && isId(f.customer)) bill.customerId = oid(f.customer);
  return { shopId: s.ctx.shop.id, branchIds: s.branchIds, from: range.from, to: range.to, products: s.products, line, bill };
}

/** A link to a report with some filters changed; empty values are dropped. */
export function reportHref(s: ReportScope, report: string, change: Filters = {}, keep = true) {
  const own: Filters = keep ? { ...s.filters } : { ...(s.period.key === "custom" ? { from: s.period.from, to: s.period.to } : { period: s.filters.period }), branch: s.filters.branch };
  delete own.sort;
  delete own.dir;
  const q = new URLSearchParams();
  const all = { ...own, ...change };
  for (const k of QUERY_KEYS) if (all[k]) q.set(k, all[k]!);
  const text = q.toString();
  return `/w/${s.ctx.shop.slug}/reports/${report}${text ? `?${text}` : ""}`;
}

export const filterText = (s: ReportScope) => ({ period: rangeLabel(s.period), compared: s.previous ? rangeLabel(s.previous) : "" });
