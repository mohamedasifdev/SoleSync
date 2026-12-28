import "server-only";
import { randomBytes } from "node:crypto";
import type { z } from "zod";
import { audit } from "@/lib/rbac/audit";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { Shop } from "@/models/Shop";
import { intelOf, MAX_EVENTS, type eventSchema, type planSchema } from "./settings";

/** The owner's choices for Retail Intelligence. Each is written by itself, so that two people saving do not undo each other. */

type Done = { ok: boolean; message: string };
const note = (ctx: WorkspaceContext, details: Record<string, unknown>) =>
  audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "intelligence.settings_changed", targetType: "shop", targetId: String(ctx.shop.id), targetLabel: ctx.shop.displayName, details });
/** Writes one choice. A shop that never made one has nothing to write into yet. */
async function write(ctx: WorkspaceContext, change: Record<string, unknown>) {
  await Shop.updateOne({ _id: ctx.shop.id, intelligence: null }, { $set: { intelligence: {} } });
  await Shop.updateOne({ _id: ctx.shop.id }, change);
}

export async function savePlan(ctx: WorkspaceContext, d: z.output<typeof planSchema>): Promise<Done> {
  await write(ctx, { $set: { "intelligence.leadDays": d.leadDays, "intelligence.coverDays": d.coverDays } });
  await note(ctx, d);
  return { ok: true, message: "Saved. The suggestions use it from now on." };
}

export async function addEvent(ctx: WorkspaceContext, e: z.output<typeof eventSchema>): Promise<Done> {
  const now = intelOf((await Shop.findById(ctx.shop.id).select("intelligence").lean())?.intelligence);
  if (now.events.length >= MAX_EVENTS) return { ok: false, message: `At most ${MAX_EVENTS} dates can be kept. Remove an old one first.` };
  if (now.events.some((x) => x.from === e.from && x.name.toLowerCase() === e.name.toLowerCase())) return { ok: false, message: "This date is on the list already." };
  await write(ctx, { $push: { "intelligence.events": { id: randomBytes(8).toString("hex"), ...e } } });
  await note(ctx, { event: e.name });
  return { ok: true, message: "Added. The next calculation takes it into account." };
}

export async function removeEvent(ctx: WorkspaceContext, id: string): Promise<Done> {
  await write(ctx, { $pull: { "intelligence.events": { id } } });
  await note(ctx, { eventRemoved: true });
  return { ok: true, message: "Removed. The next calculation leaves it out." };
}

export async function savePictures(ctx: WorkspaceContext, on: boolean): Promise<Done> {
  await write(ctx, { $set: { "intelligence.pictures": on } });
  await note(ctx, { pictures: on });
  return { ok: true, message: on ? "Picture search is on." : "Picture search is off." };
}
