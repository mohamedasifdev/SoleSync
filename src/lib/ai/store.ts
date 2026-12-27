import "server-only";
import { Types } from "mongoose";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { AiConversation, AiMessage, type AiConversationDoc, type AiMessageDoc } from "@/models/Assistant";
import { stillAllowed, type Access } from "./access";
import type { AiErrorCode, ChatMessage, ConversationRow } from "./types";

/**
 * Conversations. Each belongs to one person in one shop: every query here
 * starts from both ids of the signed-in member, so nobody else can open one,
 * not even the shop's owner.
 */

const PAGE = 25;
const MESSAGES = 60;
/** Longer than one answer may take, so a server that stopped halfway frees the conversation. */
const BUSY_MS = 150_000;

const own = (ctx: WorkspaceContext) => ({ shopId: ctx.shop.id, userId: new Types.ObjectId(ctx.userId) });
export const isId = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{24}$/i.test(v);
const until = (days: number, from = Date.now()) => new Date(from + days * 864e5);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const row = (c: Pick<AiConversationDoc, "_id" | "title" | "lastAt">): ConversationRow => ({ id: String(c._id), title: c.title, lastAt: c.lastAt.toISOString() });
export const titleOf = (question: string) => {
  const s = question.replace(/\s+/g, " ").trim();
  return s.length <= 60 ? s : `${s.slice(0, 60).replace(/\s+\S*$/, "")}…`;
};

export async function listConversations(ctx: WorkspaceContext, o: { q?: string; before?: string }): Promise<{ rows: ConversationRow[]; next: string | null }> {
  const q = o.q?.trim().slice(0, 60);
  const where: Record<string, unknown> = { ...own(ctx) };
  if (q) {
    const rx = new RegExp(escape(q), "i");
    // Only the person's own questions are searched: answers may hold something they can no longer see.
    where.$or = [{ title: rx }, { _id: { $in: await AiMessage.distinct("conversationId", { ...own(ctx), role: "user", text: rx }) } }];
  }
  const [at, id] = (o.before ?? "").split("|");
  if (at && isId(id) && !Number.isNaN(Date.parse(at))) where.$and = [{ $or: [{ lastAt: { $lt: new Date(at) } }, { lastAt: new Date(at), _id: { $lt: new Types.ObjectId(id) } }] }];
  const docs = await AiConversation.find(where).sort({ lastAt: -1, _id: -1 }).limit(PAGE + 1).select("title lastAt").lean();
  const rows = docs.slice(0, PAGE).map(row);
  const last = rows.at(-1);
  return { rows, next: docs.length > PAGE && last ? `${last.lastAt}|${last.id}` : null };
}

export const toMessage = (ctx: WorkspaceContext, m: AiMessageDoc): ChatMessage => {
  const hidden = m.role === "assistant" && !stillAllowed(ctx, m.access);
  return { id: String(m._id), role: m.role, text: hidden ? "" : m.text, status: m.status, at: m.createdAt.toISOString(), figures: !hidden && m.calls.length > 0, unmatched: hidden ? [] : m.unmatched, hidden };
};

export async function readConversation(ctx: WorkspaceContext, id: string, before?: number): Promise<(ConversationRow & { messages: ChatMessage[]; earlier: number | null; busy: boolean }) | null> {
  if (!isId(id)) return null;
  const c = await AiConversation.findOne({ ...own(ctx), _id: id }).lean();
  if (!c) return null;
  const docs = (await AiMessage.find({ ...own(ctx), conversationId: c._id, ...(before ? { seq: { $lt: before } } : {}) }).sort({ seq: -1 }).limit(MESSAGES + 1).lean()) as AiMessageDoc[];
  const shown = docs.slice(0, MESSAGES).reverse();
  return { ...row(c), messages: shown.map((m) => toMessage(ctx, m)), earlier: docs.length > MESSAGES ? shown[0].seq : null, busy: Boolean(c.busyUntil && c.busyUntil.getTime() > Date.now()) };
}

export const messageOf = async (ctx: WorkspaceContext, id: string) => (isId(id) ? ((await AiMessage.findOne({ ...own(ctx), _id: id }).lean()) as AiMessageDoc | null) : null);

export type Begun = { conversation: ConversationRow; questionId: string; question: string; seq: number };
export type BeginInput = { conversationId?: string; question?: string; requestId: string; /** The question to answer again. */ retry?: string; retentionDays: number };

/** Takes the conversation for one answer and keeps the question. */
export async function begin(ctx: WorkspaceContext, o: BeginInput): Promise<{ ok: true; begun: Begun } | { ok: false; code: AiErrorCode } | { ok: false; repeat: AiMessageDoc }> {
  const earlier = (await AiMessage.findOne({ ...own(ctx), requestId: o.requestId }).lean()) as AiMessageDoc | null;
  if (earlier) return { ok: false, repeat: earlier };
  const expiresAt = until(o.retentionDays);
  const now = new Date();

  if (!o.conversationId) {
    const question = o.question!;
    const c = await AiConversation.create({ ...own(ctx), title: titleOf(question), lastAt: now, seq: 1, busyUntil: new Date(now.getTime() + BUSY_MS), expiresAt });
    try {
      const m = await AiMessage.create({ ...own(ctx), conversationId: c._id, seq: 1, role: "user", text: question, requestId: o.requestId, expiresAt });
      return { ok: true, begun: { conversation: row(c), questionId: String(m._id), question, seq: 1 } };
    } catch (error) {
      // The same request came twice at once: the other one goes on.
      await AiConversation.deleteOne({ _id: c._id });
      if ((error as { code?: number }).code === 11000) return { ok: false, code: "busy" };
      throw error;
    }
  }

  if (!isId(o.conversationId)) return { ok: false, code: "not_found" };
  const target = o.retry ? await messageOf(ctx, o.retry) : null;
  if (o.retry && (!target || target.role !== "user" || String(target.conversationId) !== o.conversationId)) return { ok: false, code: "not_found" };
  const mine = { ...own(ctx), _id: o.conversationId };
  const c = (await AiConversation.findOneAndUpdate({ ...mine, $or: [{ busyUntil: null }, { busyUntil: { $lte: now } }] }, { $set: { busyUntil: new Date(now.getTime() + BUSY_MS), lastAt: now, expiresAt }, $inc: { seq: 1 } }, { returnDocument: "after" }).lean()) as AiConversationDoc | null;
  if (!c) return { ok: false, code: (await AiConversation.exists(mine)) ? "busy" : "not_found" };
  try {
    // The whole conversation is kept until some days after its last message.
    await AiMessage.updateMany({ ...own(ctx), conversationId: c._id }, { expiresAt });
    if (target) {
      // Answering again replaces what came after the question.
      await AiMessage.deleteMany({ ...own(ctx), conversationId: c._id, seq: { $gt: target.seq } });
      await AiMessage.updateOne({ _id: target._id }, { requestId: o.requestId });
      return { ok: true, begun: { conversation: row(c), questionId: String(target._id), question: target.text, seq: target.seq } };
    }
    const m = await AiMessage.create({ ...own(ctx), conversationId: c._id, seq: c.seq, role: "user", text: o.question!, requestId: o.requestId, expiresAt });
    return { ok: true, begun: { conversation: row(c), questionId: String(m._id), question: o.question!, seq: c.seq } };
  } catch (error) {
    await AiConversation.updateOne(mine, { busyUntil: null });
    if ((error as { code?: number }).code === 11000) return { ok: false, code: "busy" };
    throw error;
  }
}

/** Earlier messages, oldest first, for the model. */
export const recent = async (ctx: WorkspaceContext, conversationId: string, beforeSeq: number, limit: number) =>
  ((await AiMessage.find({ ...own(ctx), conversationId, seq: { $lt: beforeSeq } }).sort({ seq: -1 }).limit(limit).lean()) as AiMessageDoc[]).reverse();

export async function finish(ctx: WorkspaceContext, conversationId: string, m: { text: string; status: AiMessageDoc["status"]; calls: AiMessageDoc["calls"]; access: Access | null; unmatched: string[] }): Promise<string | null> {
  const mine = { ...own(ctx), _id: conversationId };
  const c = (await AiConversation.findOneAndUpdate(mine, { $set: { busyUntil: null, lastAt: new Date() }, $inc: { seq: 1 } }, { returnDocument: "after" }).lean()) as AiConversationDoc | null;
  // Deleted while the answer was written: nothing is kept.
  if (!c) return null;
  if (!m.text && m.status === "failed") return null;
  const doc = await AiMessage.create({ ...own(ctx), conversationId: c._id, seq: c.seq, role: "assistant", ...m, text: m.text.slice(0, 20_000), expiresAt: c.expiresAt });
  // The delete and this write may have crossed.
  if (!(await AiConversation.exists(mine))) {
    await AiMessage.deleteOne({ _id: doc._id });
    return null;
  }
  return String(doc._id);
}

export async function renameConversation(ctx: WorkspaceContext, id: string, title: string) {
  const r = isId(id) ? await AiConversation.updateOne({ ...own(ctx), _id: id }, { title }) : null;
  return r?.matchedCount ? { ok: true as const } : { ok: false as const, code: "not_found" as const };
}
export async function deleteConversation(ctx: WorkspaceContext, id: string) {
  if (!isId(id)) return { ok: false as const, code: "not_found" as const };
  // The conversation first, so an answer still being written finds nothing to join.
  const r = await AiConversation.deleteOne({ ...own(ctx), _id: id });
  await AiMessage.deleteMany({ ...own(ctx), conversationId: id });
  return r.deletedCount ? { ok: true as const } : { ok: false as const, code: "not_found" as const };
}
export async function deleteAll(ctx: WorkspaceContext) {
  await AiConversation.deleteMany(own(ctx));
  await AiMessage.deleteMany(own(ctx));
  return { ok: true as const };
}

/** A new number of days applies to every conversation of the shop, counted from its last message. */
export async function applyRetention(ctx: WorkspaceContext, days: number) {
  await AiConversation.updateMany({ shopId: ctx.shop.id }, [{ $set: { expiresAt: { $add: ["$lastAt", days * 864e5] } } }], { updatePipeline: true });
  for await (const c of AiConversation.find({ shopId: ctx.shop.id }).select("expiresAt").lean().cursor()) await AiMessage.updateMany({ conversationId: c._id }, { expiresAt: c.expiresAt });
}
