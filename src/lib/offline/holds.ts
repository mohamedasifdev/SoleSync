import "server-only";
import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { heldBy, heldByOthers, withHold } from "@/lib/inventory/engine";
import { Inventory, type OfflineHold } from "@/models/Inventory";
import { OfflineDevice, OfflineOperation, type OfflineDeviceDoc } from "@/models/Offline";
import type { StockAnswer, StockRow } from "./shared";

/**
 * Pairs set aside for offline counters. They live in the stock row, so the
 * stock engine and this file always see one truth (docs/offline.md):
 * raising happens here at once; lowering happens only after the counter has
 * lowered its own figures. Neither changes how many pairs the branch has, so
 * neither is a stock movement.
 */

/** A small steady number per size, so odd pairs are spread over the counters. */
const spread = (id: string) => parseInt(id.slice(-6), 16);

/** This counter's share of one size: `percent` of the pairs, rounded up, divided over `count` counters. */
export function shareOf(quantity: number, percent: number, index: number, count: number, variantId: string) {
  const pool = Math.min(quantity, Math.ceil((quantity * percent) / 100));
  const turn = (((index - spread(variantId)) % count) + count) % count;
  return Math.floor(pool / count) + (turn < pool % count ? 1 : 0);
}

async function withDevice<T>(deviceId: Types.ObjectId, work: () => Promise<T>): Promise<T | null> {
  const token = randomUUID();
  const deadline = Date.now() + 10_000;
  for (;;) {
    const got = await OfflineDevice.updateOne({ _id: deviceId, $or: [{ lockedUntil: null }, { lockedUntil: { $lt: new Date() } }] }, { lockToken: token, lockedUntil: new Date(Date.now() + 60_000) });
    if (got.modifiedCount) break;
    if (Date.now() > deadline) return null;
    await new Promise((r) => setTimeout(r, 60 + Math.random() * 100));
  }
  try {
    return await work();
  } finally {
    await OfflineDevice.updateOne({ _id: deviceId, lockToken: token }, { lockToken: "", lockedUntil: null });
  }
}

type Row = { _id: Types.ObjectId; variantId: Types.ObjectId; quantity: number; offlineHolds?: OfflineHold[]; updatedAt: Date };
const mineOf = (r: Row, id: string) => (r.offlineHolds ?? []).reduce((s, h) => s + (String(h.d) === id ? h.n : 0), 0);

/**
 * Gives a counter today's stock and its set-aside pairs. `unsynced` is what the
 * counter has sold and the server has not recorded; those pairs stay set aside.
 */
export async function refreshStock(device: OfflineDeviceDoc, o: { percent: number; since: number; seq: number; unsynced: Record<string, number>; full?: boolean }): Promise<StockAnswer | null> {
  await releaseLapsed(device.shopId, device.branchId);
  return withDevice(device._id, async () => {
    const now = Date.now();
    const me = String(device._id);
    const at = { shopId: device.shopId, branchId: device.branchId };
    const [current, others, rows, waiting] = await Promise.all([
      OfflineDevice.findByIdAndUpdate(device._id, { $inc: { allocSeq: 1 }, lastSeenAt: new Date(now) }, { returnDocument: "after" }).select("allocSeq").lean(),
      OfflineDevice.find({ ...at, status: "active", holdsUntil: { $gt: new Date(now) } }).select("_id").sort({ number: 1 }).lean(),
      Inventory.find(at).select("variantId quantity offlineHolds updatedAt").lean() as unknown as Promise<Row[]>,
      OfflineOperation.find({ shopId: device.shopId, deviceId: device._id, status: { $in: ["received", "review"] } }).select("payload.lines").lean(),
    ]);
    const count = Math.max(1, others.length);
    const index = Math.max(0, others.findIndex((d) => String(d._id) === me));
    const sold = new Map<string, number>();
    for (const op of waiting) for (const l of op.payload.lines) sold.set(l.item.variantId, (sold.get(l.item.variantId) ?? 0) + l.quantity);
    const target = (r: Row) => Math.max(shareOf(r.quantity, o.percent, index, count, String(r.variantId)), o.unsynced[String(r.variantId)] ?? 0, sold.get(String(r.variantId)) ?? 0);

    const raise = rows.filter((r) => target(r) > mineOf(r, me));
    if (raise.length) {
      const quantity = { $ifNull: ["$quantity", 0] };
      await Inventory.collection.bulkWrite(
        raise.map((r) => ({
          updateOne: {
            filter: { _id: r._id },
            // Only from pairs nobody holds, worked out inside the write itself.
            update: [{ $set: { offlineHolds: withHold(device._id, { $max: [heldBy(device._id), { $min: [target(r), { $max: [0, { $subtract: [quantity, heldByOthers(device._id)] }] }] }] }) } }] as never,
          },
        })),
        { ordered: false },
      );
    }
    const raised = new Set(raise.map((r) => String(r._id)));
    const fresh = raise.length ? ((await Inventory.find({ _id: { $in: raise.map((r) => r._id) } }).select("variantId quantity offlineHolds updatedAt").lean()) as unknown as Row[]) : [];
    const all = [...rows.filter((r) => !raised.has(String(r._id))), ...fresh];
    const full = Boolean(o.full) || o.seq !== current!.allocSeq - 1 || !o.since;
    // Clocks of several servers can differ a little; a row sent twice does no harm.
    const from = o.since - 120_000;
    const out: StockRow[] = all.filter((r) => (full ? r.quantity > 0 || mineOf(r, me) > 0 : raised.has(String(r._id)) || r.updatedAt.getTime() >= from)).map((r) => ({ variantId: String(r.variantId), quantity: r.quantity, held: mineOf(r, me) }));
    const excess = all.map((r) => ({ variantId: String(r.variantId), pairs: mineOf(r, me) - target(r) })).filter((e) => e.pairs > 0);
    return { now, seq: current!.allocSeq, full, rows: out, excess };
  });
}

/** Takes back pairs the counter has already given up locally. Ignored if a newer refresh has happened since. */
export async function releasePairs(device: OfflineDeviceDoc, seq: number, list: { variantId: string; pairs: number }[]): Promise<{ ok: boolean; seq: number }> {
  const done = await withDevice(device._id, async () => {
    const mine = await OfflineDevice.findOneAndUpdate({ _id: device._id, allocSeq: seq }, { $inc: { allocSeq: 1 } }, { returnDocument: "after" }).select("allocSeq").lean();
    if (!mine) return null;
    if (list.length) {
      await Inventory.collection.bulkWrite(
        list.map((e) => ({
          updateOne: {
            filter: { shopId: device.shopId, branchId: device.branchId, variantId: new Types.ObjectId(e.variantId), "offlineHolds.d": device._id },
            update: [{ $set: { offlineHolds: withHold(device._id, { $max: [0, { $subtract: [heldBy(device._id), e.pairs] }] }) } }] as never,
          },
        })),
        { ordered: false },
      );
    }
    return mine.allocSeq;
  });
  return done ? { ok: true, seq: done } : { ok: false, seq };
}

/** Returns every pair of a counter to general stock. */
export async function releaseAll(shopId: Types.ObjectId, deviceId: Types.ObjectId): Promise<number> {
  const rows = (await Inventory.find({ shopId, "offlineHolds.d": deviceId }).select("offlineHolds").lean()) as unknown as Row[];
  if (!rows.length) return 0;
  await OfflineDevice.updateOne({ _id: deviceId }, { $inc: { allocSeq: 1 } });
  await Inventory.collection.updateMany({ shopId, "offlineHolds.d": deviceId }, { $pull: { offlineHolds: { d: deviceId } } } as never);
  return rows.reduce((s, r) => s + mineOf(r, String(deviceId)), 0);
}

/** Counters whose authorization ended three days ago no longer keep pairs from the others. */
export async function releaseLapsed(shopId: Types.ObjectId, branchId?: Types.ObjectId) {
  const lapsed = await OfflineDevice.find({ shopId, ...(branchId ? { branchId } : {}), holdsUntil: { $lt: new Date() } }).select("_id").lean();
  for (const d of lapsed) {
    await releaseAll(shopId, d._id);
    await OfflineDevice.updateOne({ _id: d._id, holdsUntil: { $lt: new Date() } }, { holdsUntil: null });
  }
}
