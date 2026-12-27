import Dexie, { type Table } from "dexie";
import type { CounterCart } from "@/components/sales/cart";
import type { SaleView } from "@/lib/sales/queries";
import type { SaleAmounts, SaleTotals } from "@/lib/sales/pricing";
import type { BillingStamp, DeviceView, OfflineGrant, OfflineProduct, OfflineSale, StockRow, WorkspaceAnswer } from "../shared";

/**
 * The counter's own database. One per person, shop and branch, so nobody's
 * data is ever in reach of a query made for someone else. A small second
 * database only lists which counters exist in this browser.
 *
 * Changing the layout: add a `version(n)` below, never edit an old one, and
 * never touch `sales` in an upgrade except to add fields.
 */

export type Scope = { shopId: string; userId: string; branchId: string; slug: string };
export const scopeKey = (s: Pick<Scope, "shopId" | "userId" | "branchId">) => `${s.shopId}:${s.userId}:${s.branchId}`;

/**
 * pending: saved here only. sending: on its way. retry: failed, will be tried
 * again. auth: needs the person to log in. review and rejected: a person must
 * decide. closed: the owner decided not to record it.
 */
export type SaleStatus = "pending" | "sending" | "retry" | "auth" | "synced" | "review" | "rejected" | "closed";
export const WAITING: SaleStatus[] = ["pending", "sending", "retry", "auth"];
/** Not on the server in any form: must never be deleted from here. */
export const UNSENT: SaleStatus[] = [...WAITING, "rejected"];
/** Pairs of these bills left the shop, but the server has not taken them out of stock. */
export const OPEN: SaleStatus[] = [...UNSENT, "review"];

export type LocalSale = {
  operationId: string;
  sequence: number;
  reference: string;
  /** Exactly what is sent. Never changed after it is written. */
  payload: OfflineSale;
  /** For showing the receipt; the server works these out again. */
  amounts: SaleAmounts[];
  totals: SaleTotals;
  soldAt: number;
  status: SaleStatus;
  attempts: number;
  lastTryAt: number | null;
  nextTryAt: number;
  error: { code: string; message: string } | null;
  saleId: string;
  saleNumber: string;
  syncedAt: number | null;
};

export type VariantKey = { id: string; productId: string; sku: string; itemCode: number; barcode: string };
export type CodeRow = { key: string; productId: string; variantId: string | null; kind: "internal" | "manufacturer"; retired: boolean };
export type Draft = { id: "cart"; cart: CounterCart; requestKey: string; at: number };
export type HeldDraft = { id: string; label: string; cart: CounterCart; at: number; totalPaise: number; pairs: number };
/** A sale being tried online from this counter. It may take this counter's set-aside pairs, so they count as gone until stock is refreshed. */
export type OnlineTry = { requestKey: string; at: number; doneAt: number | null; lines: { variantId: string; quantity: number }[] };
export type LocalEvent = { id?: number; at: number; what: string; note: string };

export type Rules = {
  grantToken: string;
  stampToken: string;
  grant: OfflineGrant;
  stamp: BillingStamp;
  workspace: Omit<WorkspaceAnswer, "grant" | "stamp" | "customers" | "sales" | "brands" | "categories">;
  logo: string | null;
};
export type Meta = {
  counter: DeviceView & { publicKey: JsonWebKey };
  rules: Rules;
  /** version changes whenever products do. */
  catalogue: { at: number; fullAt: number; version: number };
  stock: { seq: number; since: number; at: number; full: boolean };
  /** A download that has not finished, to go on from. */
  progress: { full: boolean; since: number; after: string; done: number; total: number; startedAt: number; answer: WorkspaceAnswer };
  sync: { lastOkAt: number; lastTryAt: number; fails: number; nextAt: number; error: { code: string; message: string } | null; runningUntil: number };
  /** The server refused this counter; nothing may be sold offline until it says otherwise. */
  block: { code: string; message: string } | null;
  clock: { offset: number; high: number };
  pin: { salt: string; hash: string; rounds: number; fails: number; lockedUntil: number };
  sequence: number;
  readyAt: number;
  assets: { build: string; camera: boolean; pictures: number; missing: number };
  prefs: { keepDays: number };
  /** Only for browsers without Web Locks. */
  lease: { token: string; until: number };
};

export class CounterDB extends Dexie {
  meta!: Table<{ key: string; value: unknown }, string>;
  products!: Table<OfflineProduct, string>;
  variants!: Table<VariantKey, string>;
  codes!: Table<CodeRow, string>;
  brands!: Table<{ id: string; name: string }, string>;
  categories!: Table<{ id: string; name: string }, string>;
  stock!: Table<StockRow, string>;
  customers!: Table<{ id: string; name: string; mobile: string; gstin: string }, string>;
  drafts!: Table<Draft, string>;
  held!: Table<HeldDraft, string>;
  sales!: Table<LocalSale, string>;
  online!: Table<OnlineTry, string>;
  serverSales!: Table<{ id: string; at: number; sale: SaleView }, string>;
  events!: Table<LocalEvent, number>;

  constructor(readonly scope: Scope) {
    super(`solesync-offline:${scopeKey(scope)}`);
    this.version(1).stores({
      meta: "key",
      products: "id",
      variants: "id,productId,sku,itemCode,barcode",
      codes: "key,productId",
      brands: "id",
      categories: "id",
      stock: "variantId",
      customers: "id,mobile",
      drafts: "id",
      held: "id,at",
      sales: "operationId,&sequence,&reference,status,soldAt",
      online: "requestKey",
      serverSales: "id,at",
      events: "++id,at",
    });
    // Another tab has a newer version of the app: let it upgrade, and stop using the old code here.
    this.on("versionchange", () => {
      this.close();
      if (typeof window !== "undefined") window.location.reload();
    });
  }

  async read<K extends keyof Meta>(key: K): Promise<Meta[K] | undefined> {
    return (await this.meta.get(key))?.value as Meta[K] | undefined;
  }
  write<K extends keyof Meta>(key: K, value: Meta[K]) {
    return this.meta.put({ key, value });
  }
  note(what: string, note = "") {
    return this.events.add({ at: Date.now(), what, note });
  }
}

const open = new Map<string, CounterDB>();
/** The same connection for everyone on this page. */
export function counterDb(scope: Scope) {
  const key = scopeKey(scope);
  let db = open.get(key);
  if (!db) open.set(key, (db = new CounterDB(scope)));
  return db;
}

// --- Which counters exist in this browser ---------------------------------------------------

export type CounterEntry = Scope & { key: string; shopName: string; branchName: string; userName: string; role: string; ready: boolean; /** Set by logging out with bills left: no selling until this person logs in again. */ loggedOut: boolean; at: number };
class IndexDB extends Dexie {
  counters!: Table<CounterEntry, string>;
  info!: Table<{ key: string; value: string }, string>;
  constructor() {
    super("solesync-offline-counters");
    this.version(1).stores({ counters: "key,userId", info: "key" });
  }
}
let index: IndexDB | null = null;
export const counterIndex = () => (index ??= new IndexDB());

/** Names this browser. Random, says nothing about the machine, and proves nothing. */
export async function installationId() {
  const t = counterIndex();
  return t.transaction("rw", t.info, async () => {
    const saved = await t.info.get("installation");
    if (saved) return saved.value;
    const value = crypto.randomUUID();
    await t.info.put({ key: "installation", value });
    return value;
  });
}

export async function deleteCounter(scope: Scope) {
  const db = counterDb(scope);
  // Checked and emptied in one step, so a bill made in another tab at this moment is never lost.
  await db.transaction("rw", db.tables, async () => {
    if (await db.sales.where("status").anyOf(UNSENT).count()) throw new Error("unsent");
    for (const t of db.tables) await t.clear();
  });
  open.delete(scopeKey(scope));
  db.close();
  await Dexie.delete(db.name).catch(() => undefined);
  await counterIndex().counters.delete(scopeKey(scope));
  const shared = (await counterIndex().counters.toArray()).some((c) => c.shopId === scope.shopId);
  if (!shared && typeof caches !== "undefined") await caches.delete(pictureCache(scope.shopId)).catch(() => undefined);
}
export const pictureCache = (shopId: string) => `solesync-pictures-${shopId}`;

export { readHint, writeHint, type Hint } from "./hint";
