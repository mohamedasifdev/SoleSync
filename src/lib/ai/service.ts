import "server-only";
import { shopTimeZone } from "@/lib/dashboard/data";
import { formatDate, todayIn } from "@/lib/purchases/constants";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { AiMessage, type AiMessageDoc } from "@/models/Assistant";
import { accessOf, aiSettings, assistantState, closedFor, joinAccess, stillAllowed, mayUseVoice, type AssistantState } from "./access";
import { answer, type EngineResult } from "./engine";
import { customerNamesIn } from "./names";
import { withoutContacts, withoutNames } from "./private";
import { asksHow } from "./language";
import { withoutFigures } from "./grounding";
import { contextFor } from "./prompt";
import { aiProvider } from "./provider";
import type { AiProvider, Turn } from "./provider/types";
import { begin, finish, listConversations, messageOf, recent, toMessage } from "./store";
import { suggestionsFor } from "./suggestions";
import { runTool } from "./tools";
import { AI_ERRORS, type AiErrorCode, type Block, type ChatEvent, type ConversationRow, type Suggestion } from "./types";
import { endUsage, NOT_COUNTED, questionsLeft, reserve, startUsage } from "./usage";

/** Joins the parts: access, limits, the conversation, the engine and the usage record. */

/** How much of the conversation goes along with a question. */
const REPLAY_MESSAGES = 6;
const REPLAY_CHARS = 800;

export type Opening = { state: AssistantState; company: string; canManage: boolean; /** May see the rule-based findings. */ canCheck: boolean; suggestions: Suggestion[]; history: { rows: ConversationRow[]; next: string | null }; left: number; retentionDays: number; /** May speak with it. */ voice: boolean };
export async function openAssistant(ctx: WorkspaceContext): Promise<Opening> {
  const { state, settings, company } = await assistantState(ctx);
  const open = state === "ready" || state === "not_configured";
  const today = todayIn(await shopTimeZone(ctx));
  const [history, left] = await Promise.all([open ? listConversations(ctx, {}) : { rows: [], next: null }, open ? questionsLeft(ctx, settings, today) : 0]);
  return { state, company, canManage: can(ctx, "ai.manage"), canCheck: can(ctx, "reports.all") || can(ctx, "reports.branch"), suggestions: suggestionsFor((p) => can(ctx, p)), history, left, retentionDays: settings.retentionDays, voice: mayUseVoice(ctx, settings) };
}

export type AskInput = { conversationId?: string; question?: string; retry?: string; requestId: string };
export type AskOptions = { ctx: WorkspaceContext; reauthorize: () => Promise<WorkspaceContext | null>; signal: AbortSignal; emit: (e: ChatEvent) => void; provider?: AiProvider | null };

/** Answers one question from start to end. Everything it has to say goes through emit; it does not throw. */
export async function ask(input: AskInput, o: AskOptions): Promise<void> {
  const { ctx } = o;
  const fail = (code: AiErrorCode, messageId?: string) => o.emit({ type: "error", code, message: AI_ERRORS[code], ...(messageId ? { messageId } : {}) });
  const settings = await aiSettings(ctx.shop.id);
  const closed = closedFor(ctx, settings);
  if (closed) return fail(closed);
  const provider = o.provider === undefined ? aiProvider() : o.provider;
  if (!provider) return fail("not_configured");
  const question = withoutContacts(input.question?.trim() ?? "");
  if (!question && !input.retry) return fail("empty");

  const zone = await shopTimeZone(ctx);
  const today = todayIn(zone);
  const begun = await begin(ctx, { conversationId: input.conversationId, question, requestId: input.requestId, retry: input.retry, retentionDays: settings.retentionDays });
  if (!begun.ok) return "code" in begun ? fail(begun.code) : replay(ctx, begun.repeat, o.emit);
  const { conversation, questionId, seq } = begun.begun;
  o.emit({ type: "start", conversationId: conversation.id, title: conversation.title, questionId });

  const closing = { text: "", status: "failed" as AiMessageDoc["status"], calls: [] as AiMessageDoc["calls"], access: null as ReturnType<typeof accessOf> | null, unmatched: [] as string[] };
  const began = Date.now();
  let release: (() => Promise<unknown>) | null = null;
  let usageId: Awaited<ReturnType<typeof startUsage>>["_id"] | null = null;
  let result: EngineResult | null = null;
  let code: AiErrorCode | null = null;
  try {
    const place = await reserve(ctx, settings, provider, today);
    if (!place.ok) {
      await finish(ctx, conversation.id, closing);
      return fail(place.code);
    }
    release = place.release;
    usageId = (await startUsage(ctx, provider, today))._id;

    // Earlier answers the member may no longer read are not passed on either.
    const before = (await recent(ctx, conversation.id, seq, REPLAY_MESSAGES)).filter((m) => m.text && stillAllowed(ctx, m.access));
    while (before[0]?.role === "assistant") before.shift();
    const now = new Date();
    const context = contextFor(ctx, {
      today: `${today} (${formatDate(today)})`,
      weekday: now.toLocaleDateString("en-IN", { timeZone: zone, weekday: "long" }),
      time: now.toLocaleTimeString("en-IN", { timeZone: zone, hour: "numeric", minute: "2-digit" }),
      language: settings.language,
      question: begun.begun.question,
      earlier: before.filter((m) => m.role === "assistant").slice(-2).flatMap((m) => m.calls.map((c) => `${c.tool} ${JSON.stringify(c.input)}`.slice(0, 300))).slice(-6),
    });
    // Customers' names stay in the person's own history, but do not leave SoleSync.
    const names = await customerNamesIn(ctx, [begun.begun.question, ...before.map((m) => m.text)].join("\n"));
    const cut = (s: string) => (s.length > REPLAY_CHARS ? `${s.slice(0, REPLAY_CHARS)}…` : s);
    result = await answer({
      provider,
      ctx,
      reauthorize: o.reauthorize,
      ...(asksHow(begun.begun.question) ? { startWith: { tool: "app_help", input: { question: withoutNames(begun.begun.question, names).slice(0, 200) } } } : {}),
      turns: [...pairs(before.map((m) => ({ role: m.role, text: withoutNames(cut(m.role === "assistant" ? withoutFigures(m.text) : m.text), names) }))), { role: "user", text: `${context}\n${withoutNames(begun.begun.question, names)}` }],
      known: [begun.begun.question, ...before.filter((m) => m.role === "user" || !m.unmatched.length).map((m) => m.text)],
      signal: o.signal,
      emit: o.emit,
    });
    const data = result.calls.filter((c) => c.tool !== "app_help" && c.tool !== "open_page");
    closing.text = result.text;
    closing.calls = result.calls;
    closing.unmatched = result.unmatched;
    closing.access = joinAccess([data.length ? accessOf(ctx) : null, ...before.map((m) => m.access)]);
    closing.status = result.outcome === "answered" || result.outcome === "stopped" ? result.outcome : "failed";
    if (closing.status === "failed") code = result.outcome as AiErrorCode;
  } catch (error) {
    console.error("[assistant]", error);
    code = "failed";
  }
  try {
    const messageId = (await finish(ctx, conversation.id, closing)) ?? undefined;
    if (usageId) await endUsage(usageId, code ?? closing.status, result?.usage ?? null, Date.now() - began);
    if (release && code && NOT_COUNTED.includes(code)) await release();
    if (code) return fail(code, messageId);
    o.emit({ type: "done", messageId: messageId ?? "", status: closing.status as "answered" | "stopped", unmatched: closing.unmatched });
  } catch (error) {
    console.error("[assistant] not saved", error);
    fail("failed");
  }
}

/** A user turn, then an answer, and so on: two questions in a row (the first one failed) become one turn. */
function pairs(list: { role: "user" | "assistant"; text: string }[]): Turn[] {
  const out: { role: "user" | "assistant"; text: string }[] = [];
  for (const m of list) {
    const last = out.at(-1);
    if (last?.role === m.role) last.text += `\n\n${m.text}`;
    else out.push({ ...m });
  }
  // The new question follows, so the history has to end with an answer.
  if (out.at(-1)?.role === "user") out.push({ role: "assistant", text: "(This question was not answered.)" });
  return out;
}

/** The same request arrived again, for example after a lost connection: the saved answer is given, and nothing is asked twice. */
async function replay(ctx: WorkspaceContext, question: AiMessageDoc, emit: (e: ChatEvent) => void) {
  const next = (await AiMessage.findOne({ shopId: ctx.shop.id, userId: question.userId, conversationId: question.conversationId, seq: { $gt: question.seq } }).sort({ seq: 1 }).lean()) as AiMessageDoc | null;
  if (!next || next.role !== "assistant") return emit({ type: "error", code: "busy", message: AI_ERRORS.busy });
  const m = toMessage(ctx, next);
  emit({ type: "start", conversationId: String(question.conversationId), title: "", questionId: String(question._id) });
  if (m.text) emit({ type: "text", delta: m.text });
  emit({ type: "done", messageId: m.id, status: m.status === "stopped" ? "stopped" : "answered", unmatched: m.unmatched });
}

/** The cards of an old answer, read again now with today's permissions. No AI service takes part. */
export async function figuresAgain(ctx: WorkspaceContext, messageId: string): Promise<{ blocks: Block[]; missing: number } | null> {
  const m = await messageOf(ctx, messageId);
  if (!m || m.role !== "assistant" || !stillAllowed(ctx, m.access)) return null;
  const ran = await Promise.all(m.calls.slice(0, 10).map((c) => runTool(ctx, c.tool, c.input)));
  return { blocks: ran.flatMap((r) => r.blocks), missing: ran.filter((r) => !r.ok).length };
}
