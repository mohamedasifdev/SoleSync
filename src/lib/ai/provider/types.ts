import type { AiErrorCode } from "../types";

/**
 * What the assistant needs from a language model, whoever runs it. Nothing
 * outside src/lib/ai/provider knows which company answers. Another one is
 * added by writing one more adapter and naming it in ./index.ts.
 */

export type ToolSpec = { name: string; description: string; schema: Record<string, unknown> };
export type ToolCall = { id: string; name: string; /** As the model wrote it: always checked before use. */ input: unknown };
export type Turn =
  | { role: "user"; text: string }
  /** raw: what the adapter returned for this turn, handed back to it unchanged within one question. */
  | { role: "assistant"; text: string; calls?: ToolCall[]; raw?: unknown }
  | { role: "tools"; results: { id: string; content: string; failed: boolean }[] };

/** input: every token of the prompt; cached: those read from the service's cache; written: those stored in it, where that costs extra. */
export type Usage = { input: number; cached: number; written?: number; output: number };
export type ModelRequest = {
  /** The same for everyone with one role, so the service can reuse it. */
  system: string;
  turns: Turn[];
  tools: ToolSpec[];
  /** false: answer now, with what is known. */
  mayCallTools: boolean;
  maxTokens: number;
  signal: AbortSignal;
};
export type ModelEvent =
  | { type: "text"; delta: string }
  | { type: "end"; text: string; calls: ToolCall[]; stop: "answer" | "tools" | "length" | "refused"; usage: Usage; model: string; raw?: unknown };

export type AiProvider = {
  id: string;
  /** Shown to the owner: whose service the figures are sent to. */
  company: string;
  model: string;
  /** Set for a service with a free daily allowance and no billing: how much of it SoleSync may use, and what a request took. */
  free?: { dailyUnits: number; unitsOf: (u: Usage) => number };
  stream(request: ModelRequest): AsyncGenerator<ModelEvent>;
};

/** A failure in words a person can use. `detail` goes to the server's log only. */
export class AiError extends Error {
  constructor(readonly code: AiErrorCode, readonly detail = "") {
    super(code);
    this.name = "AiError";
  }
}
