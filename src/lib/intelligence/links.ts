/**
 * A suggestion handed to the purchase order or transfer form as part of its
 * address. The form is only filled in: nothing is ordered or moved until a
 * person with the permission checks it and saves it, and the server reads
 * products, stock and prices again. Pure, safe on the client.
 */
export type LinkItem = { variantId: string; quantity: number };
/** Keeps the address well under what browsers and servers accept. */
export const MAX_LINK_ITEMS = 100;

export const itemsText = (items: LinkItem[]) => items.slice(0, MAX_LINK_ITEMS).map((i) => `${i.variantId}:${i.quantity}`).join(",");
export function parseItems(text: string | undefined): LinkItem[] {
  const out = new Map<string, number>();
  for (const part of (text ?? "").split(",").slice(0, MAX_LINK_ITEMS)) {
    const m = /^([a-f0-9]{24}):(\d{1,4})$/i.exec(part);
    if (m && Number(m[2]) > 0) out.set(m[1].toLowerCase(), Number(m[2]));
  }
  return [...out].map(([variantId, quantity]) => ({ variantId, quantity }));
}
export const orderHref = (slug: string, x: { supplierId?: string | null; branchId: string; items: LinkItem[] }) => `/w/${slug}/purchases/orders/new?${new URLSearchParams({ ...(x.supplierId ? { supplier: x.supplierId } : {}), branch: x.branchId, items: itemsText(x.items) })}`;
export const transferHref = (slug: string, x: { from: string; to: string; items: LinkItem[] }) => `/w/${slug}/inventory/transfers?${new URLSearchParams({ from: x.from, to: x.to, items: itemsText(x.items) })}`;
