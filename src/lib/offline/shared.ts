import { z } from "zod";
import { objectIdString } from "@/lib/inventory/validation";
import { MAX_BILL_LINES, MAX_LINE_QUANTITY, PAY_METHODS, type BillingSettings, type DocumentType, type PayMethod } from "@/lib/sales/constants";
import type { SaleTotals } from "@/lib/sales/pricing";
import type { SaleView } from "@/lib/sales/queries";
import type { ReceiptSettings } from "@/lib/receipts/settings";
import type { Metric } from "@/lib/dashboard/data";
import type { Role } from "@/lib/rbac/permissions";
import type { SellerSnapshot } from "@/models/Sales";
import { INDIAN_STATES } from "@/lib/shop/constants";

/**
 * What an offline counter and the server say to each other. Types, limits and
 * labels only, safe on the client. docs/offline.md explains the design.
 */

export const OFFLINE_SCHEMA = 1;
/** Clocks are never exactly right. */
export const CLOCK_SLACK_MS = 5 * 60_000;
/** Pairs stay set aside this long after a counter's authorization ends. */
export const HOLD_GRACE_MS = 3 * 86_400_000;
export const SYNC_BATCH = 10;

// --- Owner's settings -------------------------------------------------------------------

export type OfflineSettings = {
  enabled: boolean;
  /** Counters of managers and cashiers wait for the owner before they work. */
  requireApproval: boolean;
  lifetimeHours: number;
  /** Bills a counter may hold before it must synchronize. */
  maxPending: number;
  /** Oldest product data a counter may sell from. */
  maxCacheHours: number;
  methods: PayMethod[];
  /** Share of each size set aside for offline counters. */
  allocationPercent: number;
};
export const DEFAULT_OFFLINE: OfflineSettings = { enabled: false, requireApproval: true, lifetimeHours: 24, maxPending: 100, maxCacheHours: 24, methods: ["cash"], allocationPercent: 50 };
export const LIFETIMES = [8, 12, 24, 48, 72] as const;
export const CACHE_AGES = [4, 8, 12, 24, 48, 72] as const;
export const SHARES = [25, 50, 75, 100] as const;

const methodValues = PAY_METHODS.map((m) => m.value) as [PayMethod, ...PayMethod[]];
const oneOf = (list: readonly number[]) => z.coerce.number().refine((n) => list.includes(n), "Choose one of the options.");
export const offlineSettingsSchema = z.object({
  enabled: z.boolean(),
  requireApproval: z.boolean(),
  lifetimeHours: oneOf(LIFETIMES),
  maxPending: z.coerce.number().int().min(5, "Allow at least 5 bills.").max(500, "At most 500 bills."),
  maxCacheHours: oneOf(CACHE_AGES),
  methods: z.array(z.enum(methodValues)).transform((m) => [...new Set<PayMethod>(["cash", ...m])]),
  allocationPercent: oneOf(SHARES),
});

// --- Authorization -----------------------------------------------------------------------

/** Signed by the server and checked by the counter (public key) and again by the server. */
export type OfflineGrant = {
  v: 1;
  id: string;
  device: string;
  user: string;
  shop: string;
  branch: string;
  role: Role;
  /** Milliseconds, by the server's clock. */
  iat: number;
  exp: number;
  methods: PayMethod[];
  maxPending: number;
  maxCacheHours: number;
};

/** Tax, discount and seller details a counter bills with, signed for the server's own later use. */
export type BillingStamp = {
  v: 1;
  device: string;
  user: string;
  shop: string;
  branch: string;
  /** The counter's product data is complete up to this moment. */
  at: number;
  taxMode: BillingSettings["taxMode"];
  roundOff: boolean;
  chargesGst: boolean;
  documentType: DocumentType;
  state: string;
  timeZone: string;
  discountLimitBp: number;
  canChangePrice: boolean;
  seller: SellerSnapshot;
};

// --- Products on a counter -----------------------------------------------------------------

/** The part of a size that decides what it costs and what the bill says. The server signs exactly this. */
export type SignedItem = {
  variantId: string;
  productId: string;
  productName: string;
  articleNumber: string;
  sku: string;
  size: string;
  sizeSystem: string;
  colour: string;
  colourHex: string;
  hsnCode: string;
  gstRate: number;
  mrpPaise: number;
  pricePaise: number;
};
export const ITEM_FIELDS = ["variantId", "productId", "productName", "articleNumber", "sku", "size", "sizeSystem", "colour", "colourHex", "hsnCode", "gstRate", "mrpPaise", "pricePaise"] as const satisfies readonly (keyof SignedItem)[];

export type OfflineVariant = { id: string; sku: string; itemCode: number; barcode: string; internalBarcode: string; size: string; colour: string; colourHex: string; pricePaise: number; active: boolean; image: string | null; sig: string };
export type OfflineCode = { key: string; code: string; kind: "internal" | "manufacturer"; variantId: string | null; retired: boolean };
export type OfflineProduct = {
  id: string;
  name: string;
  articleNumber: string;
  brandId: string;
  categoryIds: string[];
  sizeSystem: string;
  mrpPaise: number;
  gstRate: number;
  hsnCode: string;
  status: "active" | "inactive" | "archived";
  image: string | null;
  searchText: string;
  movedAt: number;
  variants: OfflineVariant[];
  codes: OfflineCode[];
};
export const itemOfVariant = (p: OfflineProduct, v: OfflineVariant): SignedItem => ({
  variantId: v.id, productId: p.id, productName: p.name, articleNumber: p.articleNumber, sku: v.sku, size: v.size, sizeSystem: p.sizeSystem, colour: v.colour, colourHex: v.colourHex,
  hsnCode: p.hsnCode, gstRate: p.gstRate, mrpPaise: p.mrpPaise, pricePaise: v.pricePaise,
});

/** quantity: pairs in the branch. held: pairs only this counter may sell offline. */
export type StockRow = { variantId: string; quantity: number; held: number };

// --- Answers -----------------------------------------------------------------------------------

export type DeviceView = { id: string; name: string; number: number; status: "active" | "pending" | "revoked" | "closed"; lastSequence: number };
export type RegisterAnswer = { device: DeviceView; publicKey: JsonWebKey; now: number };
export type WorkspaceAnswer = {
  now: number;
  grant: string;
  stamp: string;
  settings: OfflineSettings;
  shop: { id: string; slug: string; name: string; accent: string; email: string; logoUrl: string | null; receipts: ReceiptSettings };
  branch: { id: string; name: string; code: string };
  user: { id: string; name: string; role: Role };
  brands: { id: string; name: string }[];
  categories: { id: string; name: string }[];
  customers: { id: string; name: string; mobile: string; gstin: string }[];
  sales: SaleView[];
  dashboard: { scope: string; metrics: Metric[] };
};
export type CatalogueAnswer = { now: number; products: OfflineProduct[]; /** null when this was the last page. */ next: string | null; total: number; /** Every product id in the shop, on the last page of a full download. */ ids?: string[] };
export type StockAnswer = { now: number; seq: number; full: boolean; rows: StockRow[]; /** Pairs the counter should give back, once it has lowered its own figures. */ excess: { variantId: string; pairs: number }[] };

// --- An offline sale --------------------------------------------------------------------------------

const paise = z.number().int().min(0).max(1_000_000_000_00);
const discount = z.object({ kind: z.enum(["percent", "amount"]), value: paise }).refine((d) => d.kind === "amount" || d.value <= 10_000);
const signedItem = z.object({
  variantId: objectIdString, productId: objectIdString, productName: z.string().max(200), articleNumber: z.string().max(100), sku: z.string().max(100), size: z.string().max(20), sizeSystem: z.string().max(20),
  colour: z.string().max(60), colourHex: z.string().max(20), hsnCode: z.string().max(20), gstRate: z.number().min(0).max(100), mrpPaise: paise, pricePaise: paise,
});
export const operationIdSchema = z.string().regex(/^[A-Za-z0-9-]{16,80}$/);
export const REFERENCE = /^OFF-[A-Z0-9-]{1,20}-D\d{2,6}-\d{6,9}$/;

export const offlineSaleSchema = z.object({
  v: z.literal(OFFLINE_SCHEMA),
  type: z.literal("sale"),
  operationId: operationIdSchema,
  reference: z.string().regex(REFERENCE),
  sequence: z.number().int().min(1),
  shopId: objectIdString,
  branchId: objectIdString,
  deviceId: objectIdString,
  userId: objectIdString,
  cashierName: z.string().max(120),
  /** By the server's clock, as the counter knew it. */
  soldAt: z.number().int().positive(),
  grant: z.string().max(4000),
  stamp: z.string().max(8000),
  /** A bill held on the server that this one completes. */
  heldBillId: z.union([objectIdString, z.literal("")]),
  lines: z
    .array(z.object({ item: signedItem, sig: z.string().max(100), quantity: z.number().int().min(1).max(MAX_LINE_QUANTITY), unitPricePaise: paise.nullable(), discount }))
    .min(1)
    .max(MAX_BILL_LINES)
    .refine((l) => new Set(l.map((x) => x.item.variantId)).size === l.length),
  billDiscount: discount,
  customer: z.object({ id: z.union([objectIdString, z.literal("")]), name: z.string().trim().min(1).max(80), mobile: z.string().regex(/^[6-9]\d{9}$/) }).nullable(),
  placeOfSupply: z.union([z.enum(INDIAN_STATES), z.literal("")]),
  notes: z.string().max(300),
  payments: z.array(z.object({ method: z.enum(methodValues), amountPaise: paise, receivedPaise: paise, reference: z.string().trim().max(60) })).max(6),
  confirmed: z.boolean(),
  totalPaise: paise,
});
export type OfflineSale = z.output<typeof offlineSaleSchema>;

export const offlineReference = (branchCode: string, device: number, sequence: number) => `OFF-${branchCode.toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 12) || "BR"}-D${String(device).padStart(2, "0")}-${String(sequence).padStart(6, "0")}`;

// --- Review ----------------------------------------------------------------------------------------------

export const REVIEW_REASONS = {
  insufficient_stock: { label: "Not enough stock", decide: "manager", accept: false },
  product_archived: { label: "Product no longer for sale", decide: "manager", accept: true },
  price_mismatch: { label: "Price differs from the shop's price", decide: "owner", accept: true },
  price_not_allowed: { label: "Price changed without permission", decide: "owner", accept: true },
  discount_over_limit: { label: "Discount above the person's limit", decide: "owner", accept: true },
  payment_not_allowed: { label: "Payment method not allowed offline", decide: "owner", accept: true },
  authorization_expired: { label: "Sold outside the authorized time", decide: "owner", accept: true },
  clock_wrong: { label: "The counter's clock was wrong", decide: "owner", accept: true },
  data_too_old: { label: "Product data was too old", decide: "owner", accept: true },
  offline_disabled: { label: "Offline billing was turned off", decide: "owner", accept: true },
  device_revoked: { label: "Counter was revoked", decide: "owner", accept: true },
  access_revoked: { label: "Person no longer has access", decide: "owner", accept: true },
  other_user: { label: "Sent by someone else", decide: "owner", accept: true },
  branch_inactive: { label: "Branch is closed", decide: "owner", accept: false },
  already_billed: { label: "Held bill was already billed", decide: "owner", accept: false },
  contents_differ: { label: "Same bill sent with different contents", decide: "owner", accept: false },
  reference_used: { label: "Reference already used by another bill", decide: "owner", accept: false },
  total_mismatch: { label: "The total does not add up", decide: "owner", accept: false },
  bad_signature: { label: "Prices or authorization could not be verified", decide: "owner", accept: false },
} as const;
export type ReviewReason = keyof typeof REVIEW_REASONS;
/** Shown to the cashier too, so nothing here is confidential. */
export const reasonLabel = (r: string) => REVIEW_REASONS[r as ReviewReason]?.label ?? "Needs review";

/** What became of one bill, as told to the counter. */
export type SyncResult =
  | { operationId: string; status: "synced"; saleId: string; number: string; at: number }
  | { operationId: string; status: "review"; reason: ReviewReason; message: string }
  /** Decided by the owner: not recorded as a sale. */
  | { operationId: string; status: "closed"; message: string }
  /** Not accepted at all, for example unreadable. The counter keeps it. */
  | { operationId: string; status: "rejected"; message: string }
  | { operationId: string; status: "unknown" }
  | { operationId: string; status: "retry"; message: string };
export type SyncAnswer = { now: number; results: SyncResult[] };

export type OfflineTotals = SaleTotals;
