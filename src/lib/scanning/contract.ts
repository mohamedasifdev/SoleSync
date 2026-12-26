import { z } from "zod";
import type { Permission } from "@/lib/rbac/permissions";

/**
 * The scan event: one code read by any scanner, described the same way
 * whatever read it and however it travelled. See docs/scan-events.md.
 *
 * What it deliberately leaves out: the shop and the user. Those come from
 * the authenticated connection, never from the event, so a scanner cannot
 * claim to belong to a shop.
 */

export const SCAN_CONTRACT_VERSION = 1;

/** How the code was read. "keyboard" covers USB and Bluetooth scanners in keyboard mode, which a browser cannot tell apart. */
export const SCAN_SOURCES = ["camera", "keyboard", "manual", "solescan"] as const;
export type ScanSource = (typeof SCAN_SOURCES)[number];

/** What the scan is for. Each needs its own permission, checked on the server for every event. */
export const WORKFLOWS = {
  lookup: { label: "Product lookup", permission: "inventory.view", anyStatus: true },
  billing: { label: "Billing", permission: "billing.operate" },
  return: { label: "Returns and exchanges", permission: "returns.operate", anyStatus: true },
  receiving: { label: "Receiving goods", permission: "purchases.receive", anyStatus: true },
  purchase: { label: "Purchases", permission: "purchases.view" },
  stock: { label: "Stock changes", permission: "inventory.manage", anyStatus: true },
  transfer: { label: "Branch transfer", permission: "inventory.transfer" },
  count: { label: "Stock count", permission: "counts.manage", anyStatus: true },
  labels: { label: "Labels", permission: "labels.print", anyStatus: true },
} as const satisfies Record<string, { label: string; permission: Permission; /** Items marked inactive or archived are found too, because goods of that kind still turn up here. */ anyStatus?: true }>;
export type Workflow = keyof typeof WORKFLOWS;

/** Names scanners and decoding libraries use, reduced to ours. Unknown names are ignored: the format is only a hint. */
export const SYMBOLOGIES = ["ean13", "ean8", "upca", "upce", "code128", "code39", "qr", "other"] as const;
export type Symbology = (typeof SYMBOLOGIES)[number];

export const scanEventSchema = z.object({
  v: z.literal(SCAN_CONTRACT_VERSION),
  /** Unique per physical scan; a retry of the same scan keeps it. */
  eventId: z.string().regex(/^[A-Za-z0-9-]{16,64}$/),
  source: z.enum(SCAN_SOURCES),
  /** Exactly as read. Always text, so leading zeros survive. */
  value: z.string().min(1).max(500),
  format: z.enum(SYMBOLOGIES).nullable().default(null),
  /** When it was read, by the device's clock. For ordering and display only. */
  at: z.iso.datetime(),
  /** The reading device, once devices can be paired. Never trusted for access. */
  deviceId: z.string().max(64).nullable().default(null),
  /** Where the person is working. Checked against their own branches. */
  branchId: z.string().regex(/^[a-f0-9]{24}$/i),
  workflow: z.enum(Object.keys(WORKFLOWS) as [Workflow, ...Workflow[]]),
});
export type ScanEvent = z.output<typeof scanEventSchema>;

/** What a scan found. Selling details only: costs are never part of it. */
export type ScanItem = {
  variantId: string;
  productId: string;
  productName: string;
  articleNumber: string;
  sku: string;
  itemCode: number;
  internalBarcode: string;
  size: string;
  sizeSystem: string;
  colour: string;
  colourHex: string;
  image: string | null;
  pricePaise: number;
  mrpPaise: number;
  gstRate: number;
  /** Pairs at the event's branch. */
  stock: number;
  productStatus: "active" | "inactive" | "archived";
  variantStatus: "active" | "inactive";
};

export type MatchType = "product_qr" | "internal_barcode" | "manufacturer_barcode" | "sku";

export type ScanStatus =
  | "ok"
  /** Several items fit: a person chooses from `choices`. */
  | "ambiguous"
  | "unknown"
  /** Damaged, of another version, or not a product code at all (a bill's QR, a web link). */
  | "invalid"
  | "inactive"
  | "archived"
  /** The shop's own barcode of an item that has been deleted. */
  | "retired";

export type ScanResult = { v: 1; eventId: string; status: ScanStatus; code: string; message: string; matchedBy: MatchType | null; item: ScanItem | null; choices: ScanItem[] };

/** Failures before a lookup could happen, as the browser sees them. */
export type ScanFailure = { status: "network" | "denied" | "limited" | "failed"; message: string };
