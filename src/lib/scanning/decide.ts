import { cleanScan, isBarcodeFormat, lookupKeys, MAX_SCAN_LENGTH, readQr } from "@/lib/barcodes/codes";
import { WORKFLOWS, type MatchType, type ScanEvent, type ScanItem, type ScanResult } from "./contract";

/**
 * What a scanned code means, apart from where the products are looked up: the
 * server asks MongoDB (resolve.ts), an offline counter its own copy
 * (src/lib/offline/client/catalogue.ts). Both decide by these rules.
 */

export type ScanAsk = Pick<ScanEvent, "eventId" | "value" | "format" | "workflow">;
export const nameOf = (i: ScanItem) => `${i.productName}, ${i.colour}, size ${i.size}`;

function stateOf(i: ScanItem): Pick<ScanResult, "status" | "message"> {
  if (i.productStatus === "archived") return { status: "archived", message: `${nameOf(i)} is archived. Restore the product to use it.` };
  if (i.productStatus === "inactive") return { status: "inactive", message: `${i.productName} is marked inactive.` };
  if (i.variantStatus === "inactive") return { status: "inactive", message: `${nameOf(i)} is marked inactive.` };
  return { status: "ok", message: nameOf(i) };
}

export function readScan(event: ScanAsk) {
  const code = cleanScan(event.value);
  const answer = (status: ScanResult["status"], message: string, rest: Partial<ScanResult> = {}): ScanResult => ({ v: 1, eventId: event.eventId, status, code: code.slice(0, 80), message, matchedBy: null, item: null, choices: [], ...rest });
  const qr = readQr(code);
  const { anyStatus } = WORKFLOWS[event.workflow] as { anyStatus?: true };
  const state = (i: ScanItem) => (anyStatus ? { status: "ok" as const, message: nameOf(i) } : stateOf(i));

  /** Set when the code cannot be a product at all. */
  let refused: ScanResult | null = null;
  if (!code || code.length > MAX_SCAN_LENGTH) refused = answer("invalid", "This code could not be read. Scan it again.");
  else if (qr?.kind === "bill") refused = answer("invalid", "This is the QR code of a customer's bill, not a product.");
  else if (qr?.kind === "link") refused = answer("invalid", "This QR code is a web link, not a product.");
  else if (qr?.kind === "bad-product") refused = answer("invalid", "This product QR code is damaged or from a newer version. Scan the barcode instead.");

  return {
    code,
    refused,
    variantId: qr?.kind === "product" ? qr.variantId : null,
    keys: lookupKeys(code, isBarcodeFormat(event.format) ? event.format : null),
    retired: () => answer("retired", `${code} belonged to an item that was deleted. Label it again.`, { matchedBy: "internal_barcode" }),
    /** `found`: sizes the code belongs to, of which `items` could be loaded. */
    conclude(items: ScanItem[], found: number, matchedBy: MatchType): ScanResult {
      if (!items.length) return answer("unknown", qr ? "This product QR code is not from your shop, or the item was deleted." : `No product in your shop has the code ${code.slice(0, 40)}.`);
      if (items.length === 1) return { ...answer("ok", nameOf(items[0])), ...state(items[0]), matchedBy, item: items[0] };
      // Only sizes that can be used are offered; if none can, the first says why.
      const usable = items.filter((i) => state(i).status === "ok");
      if (usable.length === 1 && found === items.length && new Set(items.map((i) => i.productId)).size === 1) return { ...answer("ok", nameOf(usable[0])), matchedBy, item: usable[0] };
      if (!usable.length) return { ...answer("unknown", ""), ...state(items[0]), matchedBy, item: items[0] };
      const one = new Set(usable.map((i) => i.productId)).size === 1;
      return answer("ambiguous", one ? `This barcode is on every size of ${usable[0].productName}. Choose the size.` : "Two products share this barcode. Choose the right one.", { matchedBy, choices: usable });
    },
  };
}
