import { paiseToInput, rupeesToPaise } from "@/lib/inventory/constants";
import { percentToBp } from "@/lib/purchases/money";
import { NO_DISCOUNT, type Discount } from "@/lib/sales/pricing";
import type { Catalogue, CounterProduct, CounterVariant, CustomerPick } from "@/lib/sales/queries";

/** The bill being made, as kept in the browser: which items and how many. Prices and stock are looked up fresh. */
export type CartLine = { variantId: string; quantity: number; unitPricePaise: number | null; discount: Discount };
export type CounterCart = {
  lines: CartLine[];
  billDiscount: Discount;
  customer: CustomerPick | null;
  placeOfSupply: string;
  notes: string;
  /** The held bill this came from. */
  heldId: string;
  /** What a manager approved, so the counter knows when a change needs asking again. */
  approved: string;
};
export const EMPTY_CART: CounterCart = { lines: [], billDiscount: NO_DISCOUNT, customer: null, placeOfSupply: "", notes: "", heldId: "", approved: "" };

export type Item = { product: CounterProduct; variant: CounterVariant };
export type Items = Record<string, Item>;
export const itemsOf = (products: CounterProduct[]): Items => Object.fromEntries(products.flatMap((product) => product.variants.map((variant) => [variant.id, { product, variant }])));

export const signature = (c: Pick<CounterCart, "lines" | "billDiscount">) => JSON.stringify([[...c.lines].sort((a, b) => a.variantId.localeCompare(b.variantId)), c.billDiscount]);

/** What the server needs of a cart. */
export const cartInput = (c: CounterCart) => ({ lines: c.lines, billDiscount: c.billDiscount, customerId: c.customer?.id ?? "", placeOfSupply: c.placeOfSupply, notes: c.notes });

export const discountText = (d: Discount) => (d.value === 0 ? "" : d.kind === "percent" ? String(d.value / 100) : paiseToInput(d.value));
/** null when what was typed is not an amount or a percentage. */
export function parseDiscount(kind: Discount["kind"], text: string): Discount | null {
  if (!text.trim()) return { kind, value: 0 };
  const value = kind === "percent" ? percentToBp(text) : rupeesToPaise(text);
  return value === null ? null : { kind, value };
}

export function readCart(key: string): CounterCart | null {
  try {
    const c = JSON.parse(localStorage.getItem(key) ?? "null") as CounterCart | null;
    return c && Array.isArray(c.lines) ? { ...EMPTY_CART, ...c } : null;
  } catch {
    return null;
  }
}
/** Storage can be full or blocked; the bill on screen still works. */
export function writeCart(key: string, cart: CounterCart) {
  try {
    if (cart.lines.length || cart.customer || cart.heldId) localStorage.setItem(key, JSON.stringify(cart));
    else localStorage.removeItem(key);
  } catch {}
}

export async function fetchCatalogue(slug: string, query: Record<string, string>, signal?: AbortSignal): Promise<Catalogue> {
  const res = await fetch(`/api/w/${slug}/billing/catalogue?${new URLSearchParams(query)}`, { signal, cache: "no-store" });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

/** "1 pair", "3 pairs". */
export const pairs = (n: number) => `${n} ${n === 1 ? "pair" : "pairs"}`;
