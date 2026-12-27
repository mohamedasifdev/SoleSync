import "server-only";
import { z } from "zod";
import { listDevices } from "@/lib/offline/devices";
import { heldTotals } from "@/lib/offline/review";
import { offlineSettings } from "@/lib/offline/settings";
import { show } from "@/lib/reports/format";
import type { Metric } from "@/lib/reports/types";
import { can } from "@/lib/rbac/context";
import { findInsights } from "../insights";
import { findGuides, GUIDES } from "../knowledge";
import { pageLink, PAGES, type PageKey } from "../pages";
import { branchByName, branchInput, clean, clockOf, offlineWaiting, tool, type Tool } from "./common";

const hoursAgo = (iso: string | null) => (iso ? `${Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 36e5))} hours ago` : "never");

export const otherTools: Tool[] = [
  tool({
    name: "offline_status",
    label: "Checking offline bills",
    about: "Bills made without internet that are not recorded as sales yet, and for the owner each offline counter with its last connection. For a cashier: only their own bills.",
    allowed: (has) => has("offline.use") || has("offline.review"),
    input: z.strictObject({ ...branchInput }),
    run: async (ctx, a) => {
      const branch = branchByName(ctx, a.branch);
      const [settings, waiting, asOf, held, devices] = await Promise.all([offlineSettings(ctx.shop.id), offlineWaiting(ctx, undefined, branch?.id), clockOf(ctx), can(ctx, "offline.review") && !branch ? heldTotals(ctx) : null, can(ctx, "offline.manage") ? listDevices(ctx) : null]);
      const own = !can(ctx, "sales.all");
      const metrics: Metric[] = [
        { key: "waiting", label: own ? "Your bills waiting" : "Bills waiting", type: "int", value: waiting.bills, help: "Received by SoleSync, not recorded as sales yet." },
        { key: "worth", label: "Worth", type: "money", value: waiting.paise, help: "Total of those bills." },
        ...(held === null ? [] : [{ key: "held", label: "Pairs set aside", type: "int", value: held, help: "Kept for offline counters." } as Metric]),
      ];
      const shown = (devices ?? []).filter((d) => d.status !== "closed" && (!branch || d.branchName === branch.name)).slice(0, 10);
      const limits = ["Bills still on a counter that has not connected cannot be known here.", "Waiting bills are not in sales, stock, profit or reports."];
      return {
        data: { read_at: asOf, offline_billing: settings.enabled ? "on" : "off", figures: Object.fromEntries(metrics.map((m) => [m.label, show(m.value, m.type)])), ...(devices ? { counters: shown.map((d) => ({ counter: clean(d.name), branch: clean(d.branchName), status: d.status, last_connected: hoursAgo(d.lastSyncAt), needs_review: d.review, pairs_set_aside: d.heldPairs })) } : {}), must_mention: limits },
        blocks: [
          {
            kind: "report", id: "offline", title: "Offline bills", period: "Now", branch: branch?.name ?? (own ? "Your bills" : "Your branches"), compared: "", asOf, metrics, chart: null, warnings: limits, href: `/w/${ctx.shop.slug}/offline/review`,
            table: shown.length ? { id: "counters", title: "Counters", columns: [{ key: "name", label: "Counter", type: "text" }, { key: "branch", label: "Branch", type: "text" }, { key: "status", label: "Status", type: "text" }, { key: "last", label: "Last connected", type: "text" }, { key: "review", label: "To review", type: "int" }, { key: "held", label: "Pairs set aside", type: "int" }], rows: shown.map((d) => ({ key: d.id, cells: { name: d.name, branch: d.branchName, status: d.status, last: hoursAgo(d.lastSyncAt), review: d.review, held: d.heldPairs } })) } : null,
          },
        ],
        call: a,
      };
    },
  }),
  tool({
    name: "business_insights",
    label: "Checking what needs attention",
    about: "What deserves attention now, found by fixed rules: products and sizes running out, colours that do not sell, unsold stock, supplier payments due, branches with many returns, rising costs, waiting offline bills. Use for \"what should I do\", \"any problems\", \"suggestions\".",
    allowed: (has) => has("reports.all") || has("reports.branch"),
    input: z.strictObject({ ...branchInput }),
    run: async (ctx, a) => {
      const branch = branchByName(ctx, a.branch);
      const r = await findInsights(ctx, branch?.id);
      return {
        data: { read_at: r.asOf, found_by: "Fixed rules, not a forecast.", checked: r.checked, findings: r.items.map((i) => ({ finding: i.title, records: i.key === "overdue" || i.key === "due" ? "The suppliers and dates are on the card." : i.data, period: i.period, reason: i.why, suggestion: i.action, limits: i.limits })), ...(r.items.length ? {} : { result: "Nothing stands out by these rules." }) },
        blocks: [{ kind: "insights", id: "insights", asOf: r.asOf, items: r.items, checked: r.checked }],
        call: a,
      };
    },
  }),
  tool({
    name: "app_help",
    label: "Looking up how it works",
    about: "Checked instructions for doing something in SoleSync. Always use it for how-to questions, and give its steps as they are. Never describe a button or page it does not name.",
    allowed: () => true,
    input: z.strictObject({ question: z.string().trim().min(1).max(200).describe("What the person wants to do, in a few English words, for example \"return a product\".") }),
    run: async (ctx, a) => {
      const has = (p: Parameters<typeof can>[1]) => can(ctx, p);
      const guides = findGuides(a.question);
      if (!guides.length) return { data: { result: "No instructions match these words. If one of the topics fits, call app_help again with that topic; otherwise say there are none, and do not guess.", topics: GUIDES.filter((g) => g.allowed(has)).map((g) => g.title) }, blocks: [] };
      const links = [...new Set(guides.filter((g) => g.allowed(has) && PAGES[g.page].allowed(has)).map((g) => g.page))].map((p) => pageLink(ctx.shop.slug, p));
      return {
        data: { guides: guides.map((g) => ({ title: g.title, steps: g.steps, ...(g.notes ? { good_to_know: g.notes } : {}), who_can: g.who, this_person_can: g.allowed(has) })) },
        blocks: links.length ? [{ kind: "links", id: "help", items: links }] : [],
        call: a,
      };
    },
  }),
  tool({
    name: "open_page",
    label: "Finding the page",
    about: "Puts a button to a SoleSync page under your answer. The person presses it; you cannot open pages or do anything on them. Use when asked to open, show or go to something, or to do something you cannot do.",
    allowed: () => true,
    input: z.strictObject({ page: z.enum(Object.keys(PAGES) as [PageKey, ...PageKey[]]) }),
    run: async (ctx, a) => {
      const page = PAGES[a.page];
      if (!page.allowed((p) => can(ctx, p))) return { data: { result: "This person's role cannot open that page. The shop owner decides that." }, blocks: [] };
      return { data: { result: `A button "${page.label}" is shown under your answer. The page is not open yet.` }, blocks: [{ kind: "links", id: `page-${a.page}`, items: [pageLink(ctx.shop.slug, a.page)] }], call: a };
    },
  }),
];
