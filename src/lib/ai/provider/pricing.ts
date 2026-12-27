import type { Usage } from "./types";

/**
 * Published prices in US dollars for a million tokens, for ESTIMATES only; the
 * provider's own invoice is what counts. Checked in December 2026 at
 * https://platform.claude.com/docs/en/about-claude/pricing
 * https://developers.openai.com/api/docs/pricing
 * For any other model set AI_PRICE_INPUT and AI_PRICE_OUTPUT.
 */
type Price = { input: number; cached: number; output: number };
/** above: prompts longer than this many tokens cost more. */
const PRICES: Record<string, Price & { above?: { tokens: number; price: Price } }> = {
  "claude-haiku-5-5": { input: 0.1, cached: 0.01, output: 0.5, above: { tokens: 100_000, price: { input: 0.5, cached: 0.05, output: 2.5 } } },
  "claude-sonnet-5-6": { input: 2, cached: 0.1, output: 10 },
  "gpt-6-luna": { input: 0.1, cached: 0.01, output: 0.5 },
};

export function priceOf(model: string): (Price & { above?: { tokens: number; price: Price } }) | null {
  const [input, output] = [Number(process.env.AI_PRICE_INPUT), Number(process.env.AI_PRICE_OUTPUT)];
  if (process.env.AI_PRICE_INPUT && process.env.AI_PRICE_OUTPUT && input >= 0 && output >= 0) return { input, output, cached: input };
  return Object.hasOwn(PRICES, model) ? PRICES[model] : null;
}

/** Millionths of a dollar for one request, or null when the price is not known. `input` includes the cached tokens. */
export function costMicros(model: string, u: Usage): number | null {
  const p = priceOf(model);
  if (!p) return null;
  const rate = p.above && u.input > p.above.tokens ? p.above.price : p;
  // Anthropic charges a quarter more for the part of a prompt it stores for five minutes.
  return Math.ceil((u.input - u.cached + (u.written ?? 0) / 4) * rate.input + u.cached * rate.cached + u.output * rate.output);
}
