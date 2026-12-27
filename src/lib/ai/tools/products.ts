import "server-only";
import { z } from "zod";
import { findAvailable, type AvailableProduct } from "@/lib/inventory/availability";
import { SIZE_SYSTEMS, sizeSystemLabel } from "@/lib/inventory/constants";
import { show } from "@/lib/reports/format";
import type { WorkspaceContext } from "@/lib/rbac/context";
import type { ProductItem } from "../types";
import { branchByName, branchInput, clean, clockOf, tool, ToolProblem, type Tool } from "./common";

/** What a customer can be sold: prices and free pairs at the member's branches. Never costs. */

const MAX_ITEMS = 6;
const MAX_LINES = 60;
const rupees = z.number().min(0).max(1_000_000);
const term = (max: number) => z.string().trim().min(1).max(max);
const systems = SIZE_SYSTEMS.map((s) => s.value) as [string, ...string[]];

const card = (ctx: WorkspaceContext, p: AvailableProduct, lines: number): ProductItem => ({ ...p, lines: p.lines.slice(0, lines), moreLines: Math.max(0, p.lines.length - lines), href: `/w/${ctx.shop.slug}/products/${p.id}` });
const price = (p: AvailableProduct) => (p.fromPaise === p.toPaise ? show(p.fromPaise, "money") : `${show(p.fromPaise, "money")} to ${show(p.toPaise, "money")}`);
const words = (p: AvailableProduct, lines: number, branches: boolean) => ({
  product: clean(p.name),
  article: clean(p.article),
  ...(p.brand ? { brand: clean(p.brand) } : {}),
  ...(p.category ? { category: clean(p.category) } : {}),
  size_system: sizeSystemLabel(p.sizeSystem),
  price: price(p),
  free_pairs: p.available,
  ...(p.held ? { set_aside_for_offline_counters: p.held } : {}),
  sizes: p.lines.slice(0, lines).map((l) => ({ size: l.size, colour: clean(l.colour), price: show(l.pricePaise, "money"), free_pairs: l.available, ...(l.held ? { set_aside_offline: l.held } : {}), ...(branches && l.branches.length ? { at: l.branches.map((b) => `${clean(b.name)}: ${b.available}`).join(", ") } : {}) })),
  ...(p.lines.length > lines ? { more_sizes: p.lines.length - lines } : {}),
});
const HELD = "Pairs set aside for offline counters are not free to sell elsewhere.";

export const productTools: Tool[] = [
  tool({
    name: "find_products",
    label: "Searching products",
    about: "Searches the catalogue and says what is free to sell now: price, pairs by size, colour and branch. Use for any question whether a shoe is there, its price or its stock. Give words in English as they would stand in the catalogue (\"slipper\", \"black\"), one filter in its own field. If nothing is found, try once with fewer words.",
    allowed: (has) => has("inventory.view"),
    input: z.strictObject({
      text: term(80).optional().describe("Words of the name, brand, category or material, an article number, SKU or barcode. Not the colour or size."),
      colour: term(40).optional().describe("Colour in English."),
      size: term(12).optional().describe("Size as written on the shoe, for example 8, 42 or 7C."),
      size_system: z.enum(systems).optional().describe("Only when the person says which system."),
      min_price: rupees.optional().describe("Lowest price in rupees."),
      max_price: rupees.optional().describe("Highest price in rupees."),
      in_stock: z.boolean().default(false).describe("Only sizes with a free pair."),
      ...branchInput,
    }),
    run: async (ctx, a) => {
      if (!a.text && !a.colour && !a.size && a.max_price === undefined && a.min_price === undefined) throw new ToolProblem("Say what to look for: a name, article, colour, size or price.");
      const branch = branchByName(ctx, a.branch);
      const paise = (n: number | undefined) => (n === undefined ? undefined : Math.round(n * 100));
      const r = await findAvailable(ctx, { text: a.text, colour: a.colour, size: a.size, sizeSystem: a.size_system, minPaise: paise(a.min_price), maxPaise: paise(a.max_price), branchId: branch?.id, onlyInStock: a.in_stock }, MAX_ITEMS);
      const asOf = await clockOf(ctx);
      const asked = [a.text, a.colour, a.size && `size ${a.size}`, a.min_price !== undefined && `from ₹${a.min_price}`, a.max_price !== undefined && `up to ₹${a.max_price}`].filter(Boolean).join(", ");
      const found = [...new Set(r.items.map((p) => p.sizeSystem))];
      const notes = [
        ...(a.size && !a.size_system && found.length > 1 ? [`Size ${a.size} was found in more than one size system (${found.map(sizeSystemLabel).join(", ")}). They are different sizes: say which is which.`] : []),
        ...(r.items.some((p) => p.held) ? [HELD] : []),
        ...(r.cut ? ["The catalogue is large, so only part of it was searched. Ask for a narrower search."] : []),
      ];
      return {
        data: { read_at: asOf, branch: clean(r.branchLabel), products_found: r.total, ...(r.total > r.items.length ? { shown: r.items.length } : {}), products: r.items.map((p) => words(p, 12, r.items.length <= 3)), ...(r.total ? {} : { result: "No product matches." }), ...(notes.length ? { must_mention: notes } : {}) },
        blocks: r.items.length ? [{ kind: "products", id: "products", title: r.total === 1 ? "1 product" : `${r.total} products`, note: [clean(asked), r.branchLabel].filter(Boolean).join(", "), asOf, items: r.items.map((p) => card(ctx, p, 12)), total: r.total }] : [],
        call: a,
      };
    },
  }),
  tool({
    name: "product_details",
    label: "Opening the product",
    about: "Every size and colour of one product, with price and free pairs at each branch. Give its article number, barcode, SKU or name. If several match you get the candidates: ask which one is meant.",
    allowed: (has) => has("inventory.view"),
    input: z.strictObject({ product: term(80).describe("Article number, barcode, SKU or name."), ...branchInput }),
    run: async (ctx, a) => {
      const branch = branchByName(ctx, a.branch);
      const r = await findAvailable(ctx, { text: a.product, branchId: branch?.id }, MAX_ITEMS);
      const asOf = await clockOf(ctx);
      if (!r.total) return { data: { read_at: asOf, result: `No active product matches "${clean(a.product)}".` }, blocks: [], call: a };
      const same = r.items.filter((p) => p.name.toLowerCase() === a.product.toLowerCase());
      const one = r.total === 1 ? r.items[0] : same.length === 1 ? same[0] : null;
      if (!one) return { data: { read_at: asOf, several_match: r.items.map((p) => ({ product: clean(p.name), article: clean(p.article), price: price(p), free_pairs: p.available })), products_found: r.total, do: "Ask which one is meant." }, blocks: [{ kind: "products", id: "products", title: `${r.total} products match`, note: clean(a.product), asOf, items: r.items.map((p) => card(ctx, p, 0)), total: r.total }], call: a };
      return {
        data: { read_at: asOf, branch: clean(r.branchLabel), ...words(one, 40, true), mrp: show(one.mrpPaise, "money"), ...(one.held ? { must_mention: [HELD] } : {}) },
        blocks: [{ kind: "products", id: "product", title: one.name, note: r.branchLabel, asOf, items: [card(ctx, one, MAX_LINES)], total: 1 }],
        call: a,
      };
    },
  }),
];
