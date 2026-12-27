import "server-only";
import type { AiErrorCode } from "../types";
import { AiError, type AiProvider, type ModelEvent, type ModelRequest, type ToolCall } from "./types";

/**
 * Any service that speaks the "chat completions" protocol: OpenAI, Sarvam,
 * Groq, Mistral and others. AI_BASE_URL is the address before
 * /chat/completions. Here so that the assistant never depends on one company.
 */

type Delta = { content?: string | null; tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[] };
type Chunk = { model?: string; choices?: { delta?: Delta; finish_reason?: string | null }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } | null };

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((done) => {
    const t = setTimeout(done, ms);
    signal.addEventListener("abort", () => (clearTimeout(t), done()), { once: true });
  });

type Options = {
  apiKey: string;
  model: string;
  baseUrl: string;
  company: string;
  timeoutMs: number;
  maxTokens?: number;
  /** Fields only this service knows. */
  extra?: Record<string, unknown>;
  /** The service's own error numbers. "again": worth another try; null: judge by the HTTP status. */
  classify?: (status: number, body: string) => AiErrorCode | "again" | null;
};

export function compatibleProvider(o: Options): AiProvider {
  const url = `${o.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  return {
    id: "compatible",
    company: o.company,
    model: o.model,
    async *stream(request: ModelRequest): AsyncGenerator<ModelEvent> {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(o.timeoutMs)]);
      try {
        const content = body(o, request);
        const response = await send(url, o, content, signal);
        let text = "";
        let model = o.model;
        let finish = "";
        const usage = { input: 0, cached: 0, output: 0 };
        const calls: { id: string; name: string; args: string }[] = [];
        for await (const chunk of chunks(response)) {
          model = chunk.model ?? model;
          if (chunk.usage) Object.assign(usage, { input: chunk.usage.prompt_tokens ?? 0, output: chunk.usage.completion_tokens ?? 0, cached: chunk.usage.prompt_tokens_details?.cached_tokens ?? 0 });
          const choice = chunk.choices?.[0];
          if (!choice) continue;
          finish = choice.finish_reason ?? finish;
          for (const c of choice.delta?.tool_calls ?? []) {
            const call = (calls[c.index] ??= { id: "", name: "", args: "" });
            call.id ||= c.id ?? "";
            call.name ||= c.function?.name ?? "";
            call.args += c.function?.arguments ?? "";
          }
          if (choice.delta?.content) {
            text += choice.delta.content;
            yield { type: "text", delta: choice.delta.content };
          }
        }
        if (!finish) throw new AiError("bad_response", "stream ended early");
        const wanted: ToolCall[] = calls.filter(Boolean).map((c, i) => ({ id: c.id || `call_${i}`, name: c.name, input: parse(c.args) }));
        // Limits are counted from this, so a service that leaves it out is counted by length, rather too much than too little.
        if (!usage.input) Object.assign(usage, { input: Math.ceil(content.length / 3), output: Math.ceil((text.length + calls.reduce((n, c) => n + (c?.args.length ?? 0), 0)) / 2) });
        const stop = finish === "length" ? "length" : finish === "content_filter" ? "refused" : wanted.length ? "tools" : "answer";
        yield { type: "end", text, calls: wanted, stop, usage, model };
      } catch (error) {
        if (error instanceof AiError) throw error;
        if (request.signal.aborted) throw new AiError(request.signal.reason instanceof AiError ? request.signal.reason.code : "cancelled");
        if (signal.aborted) throw new AiError("timeout");
        throw new AiError("unavailable", error instanceof Error ? error.message.slice(0, 200) : "");
      }
    },
  };
}

function body(o: Options, r: ModelRequest) {
  return JSON.stringify({
    model: o.model,
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: Math.min(r.maxTokens, o.maxTokens ?? r.maxTokens),
    ...o.extra,
    messages: [
      { role: "system", content: r.system },
      ...r.turns.flatMap((t): unknown[] =>
        t.role === "tools"
          ? t.results.map((x) => ({ role: "tool", tool_call_id: x.id, content: x.content }))
          : [{ role: t.role, content: t.text || null, ...(t.role === "assistant" && t.calls?.length ? { tool_calls: t.calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } })) } : {}) }],
      ),
    ],
    tools: r.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.schema } })),
    tool_choice: r.mayCallTools ? "auto" : "none",
  });
}

/** Broken JSON becomes a value no tool accepts, so the model is told and nothing runs. */
const parse = (args: string): unknown => {
  try {
    return JSON.parse(args || "{}");
  } catch {
    return null;
  }
};

async function send(url: string, o: Options, content: string, signal: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${o.apiKey}` }, body: content, signal, redirect: "error" });
    if (r.ok && r.body) return r;
    const said = (await r.text().catch(() => "")).slice(0, 2000);
    const known = o.classify?.(r.status, said) ?? null;
    if (known && known !== "again") throw new AiError(known, `status ${r.status}`);
    if ((known === "again" || r.status === 429 || r.status >= 500) && attempt < 2) {
      const asked = Number(r.headers.get("retry-after"));
      await wait(Math.min(asked > 0 ? asked * 1000 : 500 * 2 ** attempt, 10_000), signal);
      signal.throwIfAborted();
      continue;
    }
    const code = r.status === 401 || r.status === 403 ? "invalid_key" : r.status === 402 ? "quota" : r.status === 404 ? "not_configured" : r.status === 413 ? "too_long" : r.status === 429 ? "rate_limited" : r.status >= 500 ? "unavailable" : "bad_response";
    throw new AiError(code, `status ${r.status}`);
  }
}

async function* chunks(response: Response): AsyncGenerator<Chunk> {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const bytes of response.body as unknown as AsyncIterable<Uint8Array>) {
    rest += decoder.decode(bytes, { stream: true });
    const lines = rest.split("\n");
    rest = lines.pop()!;
    for (const line of lines) {
      const data = line.startsWith("data:") ? line.slice(5).trim() : "";
      if (!data || data === "[DONE]") continue;
      try {
        yield JSON.parse(data) as Chunk;
      } catch {
        throw new AiError("bad_response", "stream is not JSON");
      }
    }
  }
}
