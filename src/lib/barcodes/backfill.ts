import type { Collection, ObjectId } from "mongodb";
import { canonicalKey, detectFormat, internalBarcode, writtenForms } from "./codes.ts";

/**
 * Gives barcodes to items that have none, and enters barcodes typed before
 * Phase 9 into the registry. Works on the raw collections, so the app and
 * scripts/barcode-backfill.mjs run the same code.
 *
 * Safe to repeat and to run twice at once: a number comes from the item code,
 * the unique index on (shopId, key) decides who holds it, and an item that
 * already has a barcode is never touched. Nothing is ever deleted.
 */

type VariantRow = { _id: ObjectId; shopId: ObjectId; productId: ObjectId; itemCode: number; barcode?: string | null };
type Row = Record<string, unknown> & { key: string; variantId: ObjectId | null };
export type BarcodeCollections = { variants: Collection; barcodes: Collection };
export type BackfillActor = { id: ObjectId | null; name: string };

const isDuplicate = (e: unknown) => (e as { code?: number })?.code === 11000;
/** More numbers than this already taken by manufacturers' codes for one item would be absurd. */
const ATTEMPTS = 9;

export const NEEDS_BARCODE = { internalBarcode: { $in: ["", null] } };

function internalRow(v: VariantRow, code: string, source: "auto" | "backfill", actor: BackfillActor) {
  const now = new Date();
  return { shopId: v.shopId, code, key: code, kind: "internal", format: "code128", productId: v.productId, variantId: v._id, status: "active", source, createdBy: actor.id, createdByName: actor.name, createdAt: now, updatedAt: now };
}

/**
 * Reserves an internal barcode for each item and returns them in order. The
 * reservation is the registry row itself, made before the item shows it.
 */
export async function reserveInternal(c: BarcodeCollections, items: VariantRow[], source: "auto" | "backfill", actor: BackfillActor): Promise<string[]> {
  if (!items.length) return [];
  const shopId = items[0].shopId;
  const codes: string[] = new Array(items.length).fill("");
  let open = items.map((_, i) => i);
  for (let attempt = 0; attempt <= ATTEMPTS && open.length; attempt++) {
    const wanted = open.map((i) => internalBarcode(items[i].itemCode, attempt));
    // Numbers in use as a manufacturer's barcode that is not in the registry yet.
    const typed = new Set((await c.variants.find({ shopId, barcode: { $in: wanted } }, { projection: { barcode: 1 } }).toArray()).map((v) => v.barcode as string));
    const free = open.filter((_, n) => !typed.has(wanted[n]));
    if (free.length) {
      try {
        await c.barcodes.insertMany(free.map((i) => internalRow(items[i], internalBarcode(items[i].itemCode, attempt), source, actor)), { ordered: false });
      } catch (error) {
        const errors = (error as { writeErrors?: { code?: number }[] }).writeErrors;
        if (!isDuplicate(error) && !errors?.every((e) => e.code === 11000)) throw error;
      }
      const rows = (await c.barcodes.find({ shopId, key: { $in: free.map((i) => internalBarcode(items[i].itemCode, attempt)) }, kind: "internal" }).toArray()) as unknown as Row[];
      const holder = new Map(rows.map((r) => [r.key, String(r.variantId)]));
      for (const i of free) {
        const code = internalBarcode(items[i].itemCode, attempt);
        if (holder.get(code) === String(items[i]._id)) codes[i] = code;
      }
    }
    open = open.filter((i) => !codes[i]);
  }
  if (open.length) throw new Error("No free barcode number was found.");
  return codes;
}

export type BatchResult = { done: number; lastId: ObjectId | null };

/** Gives an internal barcode to up to `limit` items that match and have none. */
export async function backfillInternal(c: BarcodeCollections, match: Record<string, unknown>, limit: number, actor: BackfillActor, source: "auto" | "backfill" = "backfill"): Promise<BatchResult> {
  const items = (await c.variants
    .find({ $and: [match, NEEDS_BARCODE] }, { projection: { shopId: 1, productId: 1, itemCode: 1 } })
    .sort({ _id: 1 })
    .limit(limit)
    .toArray()) as unknown as VariantRow[];
  if (!items.length) return { done: 0, lastId: null };
  // Batches never mix shops: numbers are per shop.
  const shop = String(items[0].shopId);
  const same = items.filter((v) => String(v.shopId) === shop);
  const codes = await reserveInternal(c, same, source, actor);
  const r = await c.variants.bulkWrite(
    same.map((v, i) => ({ updateOne: { filter: { _id: v._id, ...NEEDS_BARCODE }, update: { $set: { internalBarcode: codes[i] } } } })),
    { ordered: false },
  );
  return { done: r.modifiedCount, lastId: same[same.length - 1]._id };
}

export type LegacyResult = { checked: number; registered: number; conflicts: { variantId: string; code: string; holder: string | null }[]; lastId: ObjectId | null };

/**
 * Enters typed manufacturer barcodes into the registry, in id order after
 * `after`. A number another item already holds is flagged on the item, not
 * guessed at. With `dry`, nothing is written.
 */
export async function registerTyped(c: BarcodeCollections, match: Record<string, unknown>, limit: number, after: ObjectId | null, actor: BackfillActor, dry = false): Promise<LegacyResult> {
  const items = (await c.variants
    .find({ $and: [match, { barcode: { $type: "string", $gt: "" } }, ...(after ? [{ _id: { $gt: after } }] : [])] }, { projection: { shopId: 1, productId: 1, barcode: 1, barcodeIssue: 1 } })
    .sort({ _id: 1 })
    .limit(limit)
    .toArray()) as unknown as (VariantRow & { barcodeIssue?: string })[];
  const out: LegacyResult = { checked: items.length, registered: 0, conflicts: [], lastId: items.length ? items[items.length - 1]._id : null };
  for (const v of items) {
    const code = v.barcode!;
    const format = detectFormat(code);
    const key = canonicalKey(code, format);
    let holder = (await c.barcodes.findOne({ shopId: v.shopId, key })) as Row | null;
    if (!holder) {
      // The same number written the other way (UPC-A or EAN-13) on another item is a conflict for both.
      const twin = await c.variants.findOne({ shopId: v.shopId, _id: { $lt: v._id }, barcode: { $in: writtenForms(key) } }, { projection: { _id: 1 } });
      if (twin && dry) {
        out.conflicts.push({ variantId: String(v._id), code, holder: String(twin._id) });
        continue;
      }
      if (dry) {
        out.registered += 1;
        continue;
      }
      const now = new Date();
      try {
        await c.barcodes.insertOne({ shopId: v.shopId, code, key, kind: "manufacturer", format, productId: v.productId, variantId: v._id, status: "active", source: "backfill", createdBy: actor.id, createdByName: actor.name, createdAt: now, updatedAt: now });
        out.registered += 1;
        continue;
      } catch (error) {
        if (!isDuplicate(error)) throw error;
        holder = (await c.barcodes.findOne({ shopId: v.shopId, key })) as Row | null;
      }
    }
    const mine = holder && String(holder.variantId) === String(v._id);
    if (!mine) out.conflicts.push({ variantId: String(v._id), code, holder: holder?.variantId ? String(holder.variantId) : null });
    if (!dry && (v.barcodeIssue === "conflict") === Boolean(mine)) await c.variants.updateOne({ _id: v._id }, { $set: { barcodeIssue: mine ? "" : "conflict" } });
  }
  return out;
}
