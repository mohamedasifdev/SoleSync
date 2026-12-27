import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { AiError, type AiProvider, type ModelEvent, type ModelRequest, type ToolCall } from "./types";

/** Claude through Anthropic's official SDK. It repeats a request that failed on the way, waiting as long as the service asks. */

const EFFORTS = ["low", "medium", "high"] as const;
type Effort = (typeof EFFORTS)[number];

export function anthropicProvider(o: { apiKey: string; model: string; effort?: string; timeoutMs: number }): AiProvider {
  const client = new Anthropic({ apiKey: o.apiKey, timeout: o.timeoutMs, maxRetries: 2 });
  const effort: Effort = EFFORTS.find((e) => e === o.effort) ?? "medium";
  return {
    id: "anthropic",
    company: "Anthropic (Claude)",
    model: o.model,
    async *stream(request: ModelRequest): AsyncGenerator<ModelEvent> {
      const stream = client.messages.stream(
        {
          model: o.model,
          max_tokens: request.maxTokens,
          output_config: { effort },
          // The tools and rules are the same for a role, so later questions reuse them at a tenth of the price.
          system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
          tools: request.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema as Anthropic.Tool.InputSchema })),
          tool_choice: { type: request.mayCallTools ? "auto" : "none" },
          messages: request.turns.map(toMessage),
        },
        { signal: request.signal },
      );
      try {
        const inputs = new Map<number, string>();
        for await (const e of stream) {
          if (e.type !== "content_block_delta") continue;
          if (e.delta.type === "text_delta") yield { type: "text", delta: e.delta.text };
          else if (e.delta.type === "input_json_delta") inputs.set(e.index, (inputs.get(e.index) ?? "") + e.delta.partial_json);
        }
        const m = await stream.finalMessage();
        // The SDK mends JSON that was cut off by dropping its end, which would look up something else than was asked.
        for (const json of inputs.values()) if (json) JSON.parse(json);
        const calls: ToolCall[] = m.content.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, name: b.name, input: b.input }] : []));
        const text = m.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
        const cached = m.usage.cache_read_input_tokens ?? 0;
        const written = m.usage.cache_creation_input_tokens ?? 0;
        const usage = { input: m.usage.input_tokens + cached + written, cached, written, output: m.usage.output_tokens };
        const stop = m.stop_reason === "tool_use" ? "tools" : m.stop_reason === "max_tokens" ? "length" : m.stop_reason === "refusal" ? "refused" : "answer";
        yield { type: "end", text, calls, stop, usage, model: m.model, raw: m.content };
      } catch (error) {
        throw toAiError(error, request.signal);
      } finally {
        stream.abort();
      }
    },
  };
}

function toMessage(t: ModelRequest["turns"][number]): Anthropic.MessageParam {
  if (t.role === "user") return { role: "user", content: t.text };
  if (t.role === "tools") return { role: "user", content: t.results.map((r) => ({ type: "tool_result", tool_use_id: r.id, content: r.content, is_error: r.failed })) };
  // Within one question the turn goes back exactly as it came, as the service requires.
  return { role: "assistant", content: t.raw ? (t.raw as Anthropic.ContentBlockParam[]) : t.text };
}

export function toAiError(error: unknown, signal: AbortSignal): AiError {
  if (error instanceof AiError) return error;
  if (signal.aborted) return new AiError(signal.reason instanceof AiError ? signal.reason.code : "cancelled");
  if (error instanceof Anthropic.APIConnectionTimeoutError) return new AiError("timeout");
  if (error instanceof Anthropic.APIUserAbortError) return new AiError("cancelled");
  if (error instanceof Anthropic.APIConnectionError) return new AiError("unavailable", error.message);
  if (error instanceof Anthropic.APIError) {
    const detail = `${error.status ?? ""} ${error.type ?? ""} ${error.requestID ?? ""}`.trim();
    if (error.status === 401 || error.status === 403) return new AiError("invalid_key", detail);
    if (error.status === 402) return new AiError("quota", detail);
    if (error.status === 404) return new AiError("not_configured", `model not found: ${detail}`);
    if (error.status === 413) return new AiError("too_long", detail);
    if (error.status === 429) return new AiError("rate_limited", detail);
    if (error.status === 504) return new AiError("timeout", detail);
    if (error.status && error.status < 500) return new AiError("bad_response", detail);
    return new AiError("unavailable", detail);
  }
  // A cut stream or tool input that is not JSON: nothing of it is used.
  return new AiError("bad_response", error instanceof Error ? error.message.slice(0, 200) : "");
}
