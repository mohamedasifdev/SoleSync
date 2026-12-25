import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { Types } from "mongoose";
import { hashToken } from "@/lib/auth/tokens";
import { appUrl } from "@/lib/email";
import { ReceiptLink, type ReceiptKind, type ReceiptLinkDoc } from "@/models/Receipts";

/**
 * Customer links. A link is a bearer key: whoever has it can open that one
 * document, and nothing else. The token holds 192 bits, says nothing about the
 * bill, and is looked up by its hash.
 */

export type DocRef = { shopId: Types.ObjectId; branchId: Types.ObjectId; kind: ReceiptKind; docId: Types.ObjectId; number: string };
export type Actor = { id: string; name: string };
export type LinkState = { status: "active"; url: string; expiresAt: Date; created: boolean } | { status: "revoked" } | { status: "unavailable" };

const TOKEN = /^[A-Za-z0-9_-]{32}$/;

function tokenOf(link: Pick<ReceiptLinkDoc, "_id" | "nonce">) {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set.");
  return createHmac("sha256", secret).update(`receipt-link:${String(link._id)}:${link.nonce}`).digest("base64url").slice(0, 32);
}

/** Where customers' links point: the configured address, over HTTPS in production, never this request's host. */
export function receiptBaseUrl(): string | null {
  try {
    const url = new URL(appUrl());
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (process.env.NODE_ENV === "production" && (local || url.protocol !== "https:")) return null;
    return url.origin;
  } catch {
    return null;
  }
}

const live = (link: ReceiptLinkDoc) => link.active && link.expiresAt.getTime() > Date.now();
const isDuplicate = (e: unknown) => (e as { code?: number })?.code === 11000;

async function create(doc: DocRef, actor: Actor, days: number) {
  const _id = new Types.ObjectId();
  const nonce = randomBytes(32).toString("base64url");
  await ReceiptLink.create({ _id, ...doc, tokenHash: hashToken(tokenOf({ _id, nonce })), nonce, active: true, expiresAt: new Date(Date.now() + days * 86_400_000), createdBy: new Types.ObjectId(actor.id), createdByName: actor.name });
}

const end = (doc: DocRef, endedAs: ReceiptLinkDoc["endedAs"], name: string) => ReceiptLink.updateMany({ shopId: doc.shopId, docId: doc.docId, active: true }, { active: false, endedAs, endedAt: new Date(), endedByName: name });

/**
 * The document's link, made the first time it is needed. A link that someone
 * revoked is not quietly replaced by printing the bill again: that takes
 * `replace`.
 */
export async function receiptLink(doc: DocRef, actor: Actor, days: number, opts: { replace?: boolean } = {}): Promise<LinkState> {
  const base = receiptBaseUrl();
  if (!base) return { status: "unavailable" };
  if (opts.replace) await end(doc, "replaced", actor.name);
  let created = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    const last = await ReceiptLink.findOne({ shopId: doc.shopId, docId: doc.docId }).sort({ active: -1, createdAt: -1, _id: -1 }).lean();
    if (last && live(last)) {
      const token = tokenOf(last);
      // The secret was changed since: the old link still opens, but it can no longer be shown again.
      if (hashToken(token) === last.tokenHash) return { status: "active", url: `${base}/r/${token}`, expiresAt: last.expiresAt, created };
      await end(doc, "replaced", "");
    } else if (last?.active) await end(doc, "expired", "");
    else if (last?.endedAs === "revoked" && !opts.replace) return { status: "revoked" };
    try {
      await create(doc, actor, days);
      created = true;
    } catch (error) {
      // Another counter made it at the same moment: use that one.
      if (!isDuplicate(error)) throw error;
    }
  }
  return { status: "unavailable" };
}

export async function revokeLink(doc: DocRef, actor: Actor) {
  const r = await end(doc, "revoked", actor.name);
  return r.modifiedCount > 0;
}

export type FoundLink = { ok: true; link: ReceiptLinkDoc } | { ok: false; reason: "invalid" | "expired" | "revoked" };
export async function findLink(token: string): Promise<FoundLink> {
  if (!TOKEN.test(token)) return { ok: false, reason: "invalid" };
  const link = await ReceiptLink.findOne({ tokenHash: hashToken(token) }).lean();
  if (!link) return { ok: false, reason: "invalid" };
  if (link.endedAs === "revoked" || link.endedAs === "replaced") return { ok: false, reason: "revoked" };
  if (!live(link)) return { ok: false, reason: "expired" };
  return { ok: true, link };
}
