import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { rateLimit, retryMessage } from "@/lib/auth/rate-limit";
import { objectIdString } from "@/lib/inventory/validation";
import { cataloguePage, workspaceData } from "@/lib/offline/dataset";
import { closeDevice, deviceView, ownDevice, registerDevice, type Denied } from "@/lib/offline/devices";
import { deviceCookie } from "@/lib/offline/here";
import { refreshStock, releasePairs } from "@/lib/offline/holds";
import { operationIdSchema, SYNC_BATCH, type SyncAnswer, type SyncResult } from "@/lib/offline/shared";
import { receiveSale, statusOf, type Sender } from "@/lib/offline/sync";
import { actorName } from "@/lib/purchases/common";
import { json } from "@/lib/rbac/api";
import { activeUserId, authorize, type WorkspaceContext } from "@/lib/rbac/context";
import { Shop } from "@/models/Shop";
import { User } from "@/models/User";

/**
 * Everything an offline counter asks the server, one POST each. All answers
 * are private and never cached. Apart from handing in bills, every request
 * needs a current member with the "offline.use" permission and, after
 * registration, their own active counter.
 */

const refuse = (status: number, error: string, message: string) => NextResponse.json({ error, message }, { status, headers: { "Cache-Control": "no-store" } });
const denied = (d: Denied) => refuse(d.code === "pending" ? 409 : 403, d.code, d.message);
const MAX_BODY = 2_500_000;

const pairs = z.number().int().min(0).max(100_000);
const schemas = {
  device: z.object({ installationId: z.string().regex(/^[A-Za-z0-9-]{16,64}$/), branchId: objectIdString, name: z.string().trim().max(40).default("") }),
  workspace: z.object({ deviceId: objectIdString }),
  catalogue: z.object({ deviceId: objectIdString, since: z.number().int().min(0), after: z.union([objectIdString, z.literal("")]) }),
  stock: z.object({ deviceId: objectIdString, since: z.number().int().min(0), seq: z.number().int().min(0), full: z.boolean(), unsynced: z.record(objectIdString, pairs) }),
  release: z.object({ deviceId: objectIdString, seq: z.number().int().min(0), list: z.array(z.object({ variantId: objectIdString, pairs })).max(50_000) }),
  close: z.object({ deviceId: objectIdString }),
  /** user: whose bills these are meant to be. Left out when an owner hands in someone else's on purpose. */
  sync: z.object({ user: objectIdString.optional(), sales: z.array(z.unknown()).max(SYNC_BATCH), ask: z.array(operationIdSchema).max(200) }),
};
type Action = keyof typeof schemas;

export async function POST(request: NextRequest, { params }: RouteContext<"/api/w/[slug]/offline/[action]">) {
  const { slug, action } = await params;
  // A page on another site cannot send JSON here with the member's cookie.
  if (!request.headers.get("content-type")?.startsWith("application/json")) return refuse(415, "unsupported", "Send JSON.");
  if (!Object.hasOwn(schemas, action)) return refuse(404, "not_found", "Not found.");
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return refuse(413, "too_large", "This request is too large.");
  try {
    const userId = await activeUserId();
    if (!userId) return refuse(401, "unauthorized", "Your session has ended. Log in again.");
    const limit = await rateLimit("offline", userId);
    if (!limit.ok) return refuse(429, "limited", retryMessage(limit.retryAfterSeconds));
    const body = await request.json().catch(() => null);
    const auth = await authorize(slug, "workspace.view");

    if (action === "sync") return await sync(slug, userId, auth.ok ? auth.ctx : null, body);
    if (!auth.ok) return refuse(auth.status, auth.status === 404 ? "not_found" : "forbidden", auth.message);
    if (action !== "close" && !(auth.ctx.permissions.has("offline.use") && auth.ctx.permissions.has("billing.operate"))) return refuse(403, "forbidden", "You do not have permission to bill offline. The owner can allow it on the Team page.");
    return await run(action as Exclude<Action, "sync">, auth.ctx, body);
  } catch (error) {
    console.error(`[offline] ${action}`, error);
    return refuse(500, "failed", "Something went wrong on the server. It will be tried again.");
  }
}

async function run(action: Exclude<Action, "sync">, ctx: WorkspaceContext, body: unknown) {
  const read = <A extends Action>(a: A) => schemas[a].safeParse(body) as z.ZodSafeParseResult<z.output<(typeof schemas)[A]>>;
  const invalid = refuse(400, "invalid", "This request could not be read.");
  if (action === "device") {
    const p = read("device");
    if (!p.success) return invalid;
    const r = await registerDevice(ctx, p.data, await actorName(ctx));
    if (!r.ok) return denied(r);
    // Tells the online counter which set-aside pairs are its own. Not a key: it is checked against the member each time.
    (await cookies()).set(deviceCookie(ctx.shop.id, p.data.branchId), String(r.device._id), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 180 * 86_400 });
    return json({ device: deviceView(r.device), publicKey: r.publicKey, now: Date.now() });
  }
  if (action === "close") {
    const p = read("close");
    if (!p.success) return invalid;
    await closeDevice(ctx, p.data.deviceId);
    return json({ ok: true });
  }
  const p = read(action);
  if (!p.success) return invalid;
  const own = await ownDevice(ctx, p.data.deviceId);
  if (!own.ok) return denied(own);
  if (action === "workspace") return json(await workspaceData(ctx, own.device, own.settings, own.branch, await actorName(ctx)));
  if (action === "catalogue") return json(await cataloguePage(ctx, own.branch.id, p.data as z.output<typeof schemas.catalogue>));
  if (action === "stock") {
    const r = await refreshStock(own.device, { ...(p.data as z.output<typeof schemas.stock>), percent: own.settings.allocationPercent });
    return r ? json(r) : refuse(409, "busy", "Stock for this counter is being updated. Try again in a moment.");
  }
  const d = p.data as z.output<typeof schemas.release>;
  return json(await releasePairs(own.device, d.seq, d.list));
}

/** Also open to someone whose access has ended: the bills they were authorized to make must still reach the owner. */
async function sync(slug: string, userId: string, ctx: WorkspaceContext | null, body: unknown) {
  const p = schemas.sync.safeParse(body);
  if (!p.success) return refuse(400, "invalid", "This request could not be read.");
  if (p.data.user && p.data.user !== userId) return refuse(409, "other_user", "Someone else is logged in. These bills are sent when the person who made them logs in.");
  const [shop, user] = await Promise.all([ctx ? { _id: ctx.shop.id } : Shop.findOne({ slug }).select("_id").lean(), User.findById(userId).select("name").lean()]);
  if (!shop) return refuse(404, "not_found", "This workspace does not exist or you do not have access to it.");
  const sender: Sender = { userId, name: user?.name ?? "", shopId: shop._id, ctx };
  const results: SyncResult[] = [];
  // One after the other, oldest first, so numbers follow the order of the sales.
  for (const raw of p.data.sales) {
    try {
      results.push(await receiveSale(sender, raw));
    } catch (error) {
      console.error("[offline] bill not recorded", (error as Error).message);
      results.push({ operationId: String((raw as { operationId?: unknown })?.operationId ?? ""), status: "retry", message: "The server could not record this bill just now." });
    }
  }
  results.push(...(await statusOf(sender, p.data.ask)));
  // Someone who neither belongs to the shop nor made any of these bills learns nothing, not even that it exists.
  if (!ctx && results.every((r) => r.status === "rejected" || r.status === "unknown")) return refuse(404, "not_found", "This workspace does not exist or you do not have access to it.");
  const answer: SyncAnswer = { now: Date.now(), results };
  return json(answer);
}
