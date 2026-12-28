import "server-only";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { unmatchedFigures } from "./grounding";
import { rulesFor } from "./prompt";
import { costMicros } from "./provider/pricing";
import { AiError, type AiProvider, type ModelEvent, type ToolCall, type Turn, type Usage } from "./provider/types";
import { runTool, toolLabel, toolSpecs } from "./tools";
import type { Block } from "./types";

/**
 * One question, from the words to the answer. It knows nothing of HTTP, the
 * chat page or where conversations are kept: words go in, and text, cards and
 * progress come out, so another way of asking (voice, in a later phase) can
 * use the same engine.
 */

/** Requests to the AI service for one question; the last one may not ask for more lookups. */
const MAX_ROUNDS = 6;
const MAX_CALLS = 10;
const MAX_AT_ONCE = 4;
const MAX_TOKENS = 6000;
export const ANSWER_MS = 110_000;
const MAX_ANSWER = 12_000;

export type EngineEvent =
  | { type: "text"; delta: string }
  | { type: "tool"; id: string; label: string; state: "running" | "done" | "failed" }
  | { type: "block"; block: Block };

export type EngineResult = {
  text: string;
  calls: { tool: string; input: Record<string, unknown> }[];
  unmatched: string[];
  outcome: "answered" | "stopped" | AiError["code"];
  usage: Usage & { requests: number; lookups: number; costMicros: number | null; /** Of a free allowance. */ units: number; model: string };
};

export type EngineInput = {
  provider: AiProvider;
  ctx: WorkspaceContext;
  /** Reads the member's access again; null when it has ended. Called before every lookup. */
  reauthorize: () => Promise<WorkspaceContext | null>;
  /** Earlier turns, then the question. */
  turns: Turn[];
  /** A lookup made before the model is asked, because it has to be read whatever the model would choose. */
  startWith?: { tool: string; input: Record<string, unknown> };
  /** Texts whose figures an answer may repeat: the question and earlier answers. */
  known: string[];
  signal: AbortSignal;
  emit: (e: EngineEvent) => void;
};

const GAP = /\[figure/i;

export async function answer(o: EngineInput): Promise<EngineResult> {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(new AiError("timeout")), ANSWER_MS);
  const signal = AbortSignal.any([o.signal, limit.signal]);
  const system = rulesFor(o.ctx.role);
  const tools = toolSpecs(o.ctx);
  const turns = [...o.turns];
  const sources = [...o.known];
  const seen = new Set<string>();
  const result: EngineResult = { text: "", calls: [], unmatched: [], outcome: "answered", usage: { input: 0, cached: 0, output: 0, requests: 0, lookups: 0, costMicros: 0, units: 0, model: o.provider.model } };
  const say = (delta: string) => {
    const room = MAX_ANSWER - result.text.length;
    if (room <= 0) return;
    const part = delta.slice(0, room);
    result.text += part;
    o.emit({ type: "text", delta: part });
  };

  /** Earlier answers came without their amounts, and a small model may copy the gap instead of looking the amount up. */
  const gaps = o.turns.some((t) => t.role === "assistant" && GAP.test(t.text));
  let corrected = false;

  try {
    if (o.startWith) {
      const calls = [{ id: "call_first", name: o.startWith.tool, input: o.startWith.input }];
      const results = await lookUp(o, calls, result, seen, signal);
      sources.push(...results.map((r) => r.content));
      turns.push({ role: "assistant", text: "", calls }, { role: "tools", results });
    }
    for (let round = 1; round <= MAX_ROUNDS; round++) {
      const mayCallTools = round < MAX_ROUNDS && result.usage.lookups < MAX_CALLS;
      // Words said before a lookup and after it are separate paragraphs.
      let gap = result.text !== "" && !result.text.endsWith("\n");
      // Until something was looked up, the words wait here, so that an answer with a gap never reaches the screen.
      const checking = gaps && !corrected && mayCallTools && !result.usage.lookups;
      let waiting = "";
      const end = await once(
        o.provider,
        { system, turns, tools, mayCallTools, maxTokens: MAX_TOKENS, signal },
        withoutCalls((delta) => {
          if (checking) return void (waiting += delta);
          if (gap && delta.trim()) {
            say("\n\n");
            gap = false;
          }
          say(delta);
        }),
        () => void result.usage.requests++,
      );
      addUsage(result.usage, end, o.provider);
      if (end.stop === "refused") throw new AiError("refused");
      if (end.stop === "length" && !result.text) throw new AiError("bad_response", "no answer within the token limit");
      if (waiting && end.stop !== "tools" && GAP.test(waiting)) {
        corrected = true;
        turns.push({ role: "assistant", text: waiting }, { role: "user", text: "That answer has [figure] where an amount belongs. Look the amounts up now with your tools, then answer the same question again." });
        continue;
      }
      if (waiting.trim()) say(`${gap ? "\n\n" : ""}${waiting}`);
      if (end.stop !== "tools" || !end.calls.length || !mayCallTools) break;

      turns.push({ role: "assistant", text: end.text, calls: end.calls, raw: end.raw });
      const results = await lookUp(o, end.calls, result, seen, signal);
      sources.push(...results.map((r) => r.content));
      turns.push({ role: "tools", results });
    }
    if (!result.text.trim()) throw new AiError("bad_response", "the answer was empty");
  } catch (error) {
    const e = error instanceof AiError ? error : signal.aborted ? new AiError(limit.signal.aborted ? "timeout" : "cancelled") : null;
    if (!e) throw error;
    if (e.detail) console.error("[assistant] provider:", e.code, e.detail);
    result.outcome = e.code === "cancelled" ? "stopped" : e.code;
  } finally {
    clearTimeout(timer);
  }
  result.unmatched = [...unmatchedFigures(result.text, sources), ...(GAP.test(result.text) ? ["[figure]"] : [])];
  return result;
}

/**
 * Small models sometimes write a lookup or a button as text: "[button: sales]",
 * "open_page(page='sales')". A line that starts like one is held back until it
 * is clear, and left out if it is one. All other words pass at once.
 */
const CALL_LINE = /^[\s\-*•`[(]*(button\s*[:=]|(call\s*:?\s*)?(open_page|app_help)\b)/i;
const MAY_BE = /^[\s\-*•`[(]*(b(u(t(t(o(n(\s*)?)?)?)?)?)?|c(a(l(l(\s*:?\s*)?)?)?)?|(call\s*:?\s*)?(o(p(e(n(_(p(a(g(e)?)?)?)?)?)?)?)?|a(p(p(_(h(e(l(p)?)?)?)?)?)?)?))?$/i;
export function withoutCalls(say: (delta: string) => void) {
  let line = "";
  let held = true;
  const flush = () => {
    if (held && line && !CALL_LINE.test(line)) say(line);
    line = "";
    held = true;
  };
  return {
    add(delta: string) {
      for (const part of delta.split(/(?<=\n)/)) {
        if (held) {
          line += part;
          if (!CALL_LINE.test(line) && !MAY_BE.test(line)) {
            say(line);
            held = false;
          }
        } else say(part);
        if (part.endsWith("\n")) {
          if (held) flush();
          line = "";
          held = true;
        }
      }
    },
    end: flush,
  };
}

/** One request to the service. It is repeated once if it broke off, or stayed silent, before a single word arrived. */
async function once(provider: AiProvider, request: Parameters<AiProvider["stream"]>[0], say: ReturnType<typeof withoutCalls>, count: () => void) {
  for (let attempt = 1; ; attempt++) {
    let spoke = false;
    try {
      count();
      for await (const e of provider.stream(request)) {
        if (e.type === "end") {
          say.end();
          return e;
        }
        spoke = true;
        say.add(e.delta);
      }
      say.end();
      throw new AiError("bad_response", "the stream ended without an end");
    } catch (error) {
      if (!(error instanceof AiError) || !["bad_response", "timeout"].includes(error.code) || spoke || attempt > 1 || request.signal.aborted) throw error;
    }
  }
}

function addUsage(sum: EngineResult["usage"], end: Extract<ModelEvent, { type: "end" }>, provider: AiProvider) {
  sum.units += provider.free?.unitsOf(end.usage) ?? 0;
  const cost = provider.free ? 0 : costMicros(end.model, end.usage) ?? costMicros(sum.model, end.usage);
  sum.input += end.usage.input;
  sum.cached += end.usage.cached;
  sum.output += end.usage.output;
  sum.costMicros = cost === null || sum.costMicros === null ? null : sum.costMicros + cost;
}

async function lookUp(o: EngineInput, calls: ToolCall[], result: EngineResult, seen: Set<string>, signal: AbortSignal) {
  const one = async (call: ToolCall) => {
    if (signal.aborted) return { id: call.id, content: "Stopped.", failed: true };
    const key = `${call.name} ${JSON.stringify(call.input)}`;
    // The service needs an answer to every request it made, also to those not carried out.
    if (seen.has(key)) return { id: call.id, content: "This was already looked up above.", failed: false };
    if (result.usage.lookups >= MAX_CALLS) return { id: call.id, content: "Too many lookups for one question. Answer with what you have.", failed: true };
    seen.add(key);
    result.usage.lookups++;
    o.emit({ type: "tool", id: call.id, label: toolLabel(call.name), state: "running" });
    // Access can end while an answer is being written, so it is read again each time.
    const ctx = await o.reauthorize();
    if (!ctx || !can(ctx, "ai.use")) throw new AiError("role");
    const ran = await runTool(ctx, call.name, call.input);
    if (signal.aborted) return { id: call.id, content: "Stopped.", failed: true };
    o.emit({ type: "tool", id: call.id, label: toolLabel(call.name), state: ran.ok ? "done" : "failed" });
    for (const block of ran.blocks) o.emit({ type: "block", block });
    if (ran.call) result.calls.push(ran.call);
    return { id: call.id, content: ran.content, failed: !ran.ok };
  };
  const out: Awaited<ReturnType<typeof one>>[] = [];
  for (let i = 0; i < calls.length; i += MAX_AT_ONCE) out.push(...(await Promise.all(calls.slice(i, i + MAX_AT_ONCE).map(one))));
  return out;
}
