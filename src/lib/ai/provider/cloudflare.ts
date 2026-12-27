import "server-only";
import type { AiErrorCode } from "../types";
import { compatibleProvider } from "./compatible";
import type { AiProvider, Usage } from "./types";

/**
 * Cloudflare Workers AI on its free plan: 10,000 "neurons" a day at no
 * charge, starting again at 00:00 UTC. An account on that plan is refused
 * beyond it (error 3036) and never billed. Cloudflare says it neither trains
 * on what is sent nor keeps it. Checked in December 2026 at
 * https://developers.cloudflare.com/workers-ai/platform/pricing/
 * https://developers.cloudflare.com/workers-ai/platform/data-usage/
 * https://developers.cloudflare.com/workers-ai/platform/errors/
 */

export const FREE_NEURONS_A_DAY = 10_000;
/** Neurons for a million tokens. Only these may be chosen: each works on the free plan and can make lookups. */
export const FREE_MODELS: Record<string, { name: string; input: number; output: number }> = {
  "@cf/google/gemma-4-26b-a4b-it": { name: "Gemma 4", input: 9_091, output: 27_273 },
  "@cf/zai-org/glm-4.7-flash": { name: "GLM 4.7 Flash", input: 5_500, output: 36_400 },
  "@cf/openai/gpt-oss-120b": { name: "gpt-oss-120b", input: 31_818, output: 68_182 },
};
export const DEFAULT_FREE_MODEL = "@cf/google/gemma-4-26b-a4b-it";
/** Answers are short; a run-away one must not eat the day's allowance. */
const MAX_TOKENS = 2000;

const neurons = (model: string) => (u: Usage) => Math.ceil((u.input * FREE_MODELS[model].input + u.output * FREE_MODELS[model].output) / 1e6);

/** What Cloudflare's own error numbers mean here. "again": worth another try. */
export function cloudflareError(status: number, body: string): AiErrorCode | "again" | null {
  if (/\b3036\b|daily free allocation/i.test(body)) return "free_limit";
  if (/\b3040\b/.test(body)) return "again";
  if (/\b(5035|5007|5028|3042|3041|5018)\b/.test(body)) return "not_configured";
  if (status === 408) return "timeout";
  return null;
}

export function cloudflareProvider(o: { accountId: string; token: string; model: string; effort?: string; dailyNeurons: number; timeoutMs: number; /** Tests only. */ baseUrl?: string }): AiProvider {
  const thinks = o.effort === "medium" || o.effort === "high";
  return {
    ...compatibleProvider({
      apiKey: o.token,
      model: o.model,
      baseUrl: o.baseUrl ?? `https://api.cloudflare.com/client/v4/accounts/${o.accountId}/ai/v1`,
      company: "Cloudflare Workers AI",
      timeoutMs: o.timeoutMs,
      maxTokens: MAX_TOKENS,
      // gpt-oss always reasons and takes a level; the others can go without, which saves most of the allowance.
      extra: o.model.includes("gpt-oss") ? { reasoning_effort: o.effort ?? "low" } : { chat_template_kwargs: { enable_thinking: thinks } },
      classify: cloudflareError,
    }),
    id: "cloudflare",
    free: { dailyUnits: o.dailyNeurons, unitsOf: neurons(o.model) },
  };
}
