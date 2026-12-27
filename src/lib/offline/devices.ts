import "server-only";
import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { audit } from "@/lib/rbac/audit";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { Branch } from "@/models/Branch";
import { nextNumbers } from "@/models/Counter";
import { Inventory } from "@/models/Inventory";
import { ensureOfflineIndexes, OfflineDevice, OfflineOperation, type OfflineDeviceDoc } from "@/models/Offline";
import { releaseAll, releaseLapsed } from "./holds";
import { offlineSettings, type StoredSettings } from "./settings";
import { HOLD_GRACE_MS, type DeviceView, type OfflineGrant } from "./shared";
import { grantPublicKey, signGrant } from "./signing";

/** Offline counters: preparing, approving, authorizing and revoking them. */

const oid = (id: string) => new Types.ObjectId(id);
export type Denied = { ok: false; code: "off" | "pending" | "revoked" | "unknown_device" | "branch"; message: string };
const deny = (code: Denied["code"], message: string): Denied => ({ ok: false, code, message });
const isDuplicate = (e: unknown) => (e as { code?: number })?.code === 11000;

export const deviceView = (d: OfflineDeviceDoc): DeviceView => ({ id: String(d._id), name: d.name, number: d.number, status: d.status, lastSequence: d.lastSequence });

/** Prepares this browser as a counter, or finds the one it already is. */
export async function registerDevice(ctx: WorkspaceContext, input: { installationId: string; branchId: string; name: string }, userName: string): Promise<{ ok: true; device: OfflineDeviceDoc; publicKey: JsonWebKey } | Denied> {
  const settings = await offlineSettings(ctx.shop.id);
  if (!settings.enabled) return deny("off", "Offline billing is turned off for this shop. The owner can turn it on under Offline billing.");
  const branch = ctx.branches.find((b) => b.id === input.branchId && b.status === "active");
  if (!branch) return deny("branch", "You cannot work at that branch.");
  await ensureOfflineIndexes();
  const mine = { shopId: ctx.shop.id, userId: oid(ctx.userId), branchId: oid(branch.id), installationId: input.installationId };
  const first = ctx.role === "owner" || !settings.requireApproval ? "active" : "pending";
  let device = (await OfflineDevice.findOne(mine).lean()) as OfflineDeviceDoc | null;
  if (!device) {
    const number = await nextNumbers(`offline-device:${ctx.shop.id}`);
    try {
      device = (await OfflineDevice.create({ ...mine, number, name: input.name || `Counter ${number}`, userName, status: first, statusBy: userName, lastSeenAt: new Date() })).toObject() as OfflineDeviceDoc;
      await record(ctx, device, first === "pending" ? "asked to prepare offline counter" : "prepared offline counter");
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      device = (await OfflineDevice.findOne(mine).lean()) as OfflineDeviceDoc;
    }
  } else if (device.status === "closed") {
    device = (await OfflineDevice.findOneAndUpdate({ _id: device._id, status: "closed" }, { status: first, statusAt: new Date(), statusBy: userName, userName, ...(input.name ? { name: input.name } : {}) }, { returnDocument: "after" }).lean()) as OfflineDeviceDoc | null;
    if (!device) return deny("unknown_device", "Try again.");
    await record(ctx, device, "prepared offline counter");
  }
  if (device.status === "revoked") return deny("revoked", "The owner revoked offline billing on this counter.");
  return { ok: true, device, publicKey: grantPublicKey() };
}

/** This member's own active counter. Every offline request after registration goes through here. */
export async function ownDevice(ctx: WorkspaceContext, deviceId: string): Promise<{ ok: true; device: OfflineDeviceDoc; settings: StoredSettings; branch: { id: string; name: string; code: string } } | Denied> {
  const [settings, device] = await Promise.all([offlineSettings(ctx.shop.id), Types.ObjectId.isValid(deviceId) ? OfflineDevice.findOne({ _id: deviceId, shopId: ctx.shop.id, userId: ctx.userId }).lean() : null]);
  if (!device) return deny("unknown_device", "This counter is not known to the server. Prepare it again.");
  if (!settings.enabled) return deny("off", "Offline billing is turned off for this shop.");
  if (device.status === "pending") return deny("pending", "Waiting for the owner to approve this counter.");
  if (device.status !== "active") return deny("revoked", "The owner revoked offline billing on this counter.");
  const branch = ctx.branches.find((b) => b.id === String(device.branchId) && b.status === "active");
  if (!branch) return deny("branch", "You no longer work at this counter's branch, or the branch is closed.");
  return { ok: true, device: device as OfflineDeviceDoc, settings, branch };
}

/** A new, time-limited permission to bill offline. Each one replaces the last. */
export async function issueGrant(ctx: WorkspaceContext, device: OfflineDeviceDoc, settings: StoredSettings) {
  const iat = Date.now();
  const grant: OfflineGrant = {
    v: 1,
    id: randomUUID(),
    device: String(device._id),
    user: ctx.userId,
    shop: String(ctx.shop.id),
    branch: String(device.branchId),
    role: ctx.role,
    iat,
    exp: iat + settings.lifetimeHours * 3_600_000,
    methods: settings.methods,
    maxPending: settings.maxPending,
    maxCacheHours: settings.maxCacheHours,
  };
  await OfflineDevice.updateOne({ _id: device._id }, { grantId: grant.id, grantExpiresAt: new Date(grant.exp), holdsUntil: new Date(grant.exp + HOLD_GRACE_MS), lastSeenAt: new Date(iat) });
  return signGrant(grant);
}

/** The person stops using this counter. The browser calls it only when nothing is waiting to be sent. */
export async function closeDevice(ctx: WorkspaceContext, deviceId: string) {
  const device = (await OfflineDevice.findOneAndUpdate({ _id: oid(deviceId), shopId: ctx.shop.id, userId: oid(ctx.userId), status: { $in: ["active", "pending"] } }, { status: "closed", statusAt: new Date(), statusBy: "", grantExpiresAt: null, holdsUntil: null }).lean()) as OfflineDeviceDoc | null;
  if (!device) return;
  await releaseAll(ctx.shop.id, device._id);
  await record(ctx, device, "removed offline counter");
}

const record = (ctx: WorkspaceContext, device: OfflineDeviceDoc, change: string) => audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "offline.device_changed", targetType: "device", targetId: String(device._id), targetLabel: `${device.name} (${device.userName})`, details: { change } });

// --- For the owner ---------------------------------------------------------------------------

export type DeviceRow = { id: string; name: string; number: number; userName: string; branchName: string; status: OfflineDeviceDoc["status"]; lastSyncAt: string | null; lastSeenAt: string | null; grantExpiresAt: string | null; heldPairs: number; review: number };

export async function listDevices(ctx: WorkspaceContext): Promise<DeviceRow[]> {
  await releaseLapsed(ctx.shop.id);
  const [devices, branches, held, review] = await Promise.all([
    OfflineDevice.find({ shopId: ctx.shop.id }).sort({ status: 1, number: 1 }).limit(200).lean(),
    Branch.find({ shopId: ctx.shop.id }).select("name").lean(),
    Inventory.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { shopId: ctx.shop.id, "offlineHolds.0": { $exists: true } } }, { $unwind: "$offlineHolds" }, { $group: { _id: "$offlineHolds.d", n: { $sum: "$offlineHolds.n" } } }]),
    OfflineOperation.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { shopId: ctx.shop.id, status: "review" } }, { $group: { _id: "$deviceId", n: { $sum: 1 } } }]),
  ]);
  const of = (list: { _id: Types.ObjectId; n: number }[], id: unknown) => list.find((x) => String(x._id) === String(id))?.n ?? 0;
  const iso = (d: Date | null) => d?.toISOString() ?? null;
  return devices.map((d) => ({
    id: String(d._id), name: d.name, number: d.number, userName: d.userName, status: d.status, branchName: branches.find((b) => String(b._id) === String(d.branchId))?.name ?? "",
    lastSyncAt: iso(d.lastSyncAt), lastSeenAt: iso(d.lastSeenAt), grantExpiresAt: iso(d.grantExpiresAt), heldPairs: of(held, d._id), review: of(review, d._id),
  }));
}

export type DeviceChange = "approve" | "revoke" | "restore" | "release";
export async function changeDevice(ctx: WorkspaceContext, deviceId: string, change: DeviceChange, by: string): Promise<{ ok: boolean; message: string }> {
  if (!can(ctx, "offline.manage")) return { ok: false, message: "Only the owner can change offline counters." };
  const where = { _id: oid(deviceId), shopId: ctx.shop.id };
  const set = (status: OfflineDeviceDoc["status"], from: OfflineDeviceDoc["status"][]) => OfflineDevice.findOneAndUpdate({ ...where, status: { $in: from } }, { status, statusAt: new Date(), statusBy: by }, { returnDocument: "after" }).lean() as Promise<OfflineDeviceDoc | null>;
  if (change === "release") {
    const device = (await OfflineDevice.findOne(where).lean()) as OfflineDeviceDoc | null;
    if (!device) return { ok: false, message: "This counter was not found." };
    if (device.status === "active") return { ok: false, message: "This counter may still be selling these pairs. Revoke it first, or release them from the counter itself." };
    const pairs = await releaseAll(ctx.shop.id, device._id);
    await record(ctx, device, `released ${pairs} pairs of offline counter`);
    return { ok: true, message: pairs ? `${pairs} ${pairs === 1 ? "pair is" : "pairs are"} back in general stock.` : "Nothing was set aside for this counter." };
  }
  const device = change === "revoke" ? await set("revoked", ["active", "pending"]) : await set("active", [change === "approve" ? "pending" : "revoked"]);
  if (!device) return { ok: false, message: "This counter has already changed. Refresh to see it." };
  await record(ctx, device, { approve: "approved offline counter", revoke: "revoked offline counter", restore: "allowed again offline counter" }[change]);
  return {
    ok: true,
    message: { approve: `${device.name} can now be prepared.`, restore: `${device.name} may bill offline again.`, revoke: `${device.name} is revoked. If it has no internet, it can keep billing until its authorization ends; those bills will come to you for review.` }[change],
  };
}

export const pendingDevices = (ctx: WorkspaceContext) => (can(ctx, "offline.manage") ? OfflineDevice.countDocuments({ shopId: ctx.shop.id, status: "pending" }) : Promise.resolve(0));
