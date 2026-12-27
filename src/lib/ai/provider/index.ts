import "server-only";
import { anthropicProvider } from "./anthropic";
import { cloudflareProvider, DEFAULT_FREE_MODEL, FREE_MODELS, FREE_NEURONS_A_DAY } from "./cloudflare";
import { compatibleProvider } from "./compatible";
import type { AiProvider } from "./types";

/**
 * The AI service this installation uses, from the server's environment, or
 * null while none is set up. One service and one model: when it fails the
 * person is told, and nothing moves to another one by itself.
 *
 * SoleSync runs on a free service. Any other can cost money, so a key for one
 * does nothing until AI_ALLOW_PAID is set to true as well.
 */

const DEFAULT_CLAUDE = "claude-haiku-5-5";
/** For one request to the service. The whole answer has its own limit (engine.ts). */
const TIMEOUT_MS = 45_000;
/** Services whose free plan uses what is sent for training or lets people read it: never for a shop's records. */
const UNSUITABLE = /(^|\.)(googleapis\.com|openrouter\.ai)$/;

const isLocal = (url: URL) => url.hostname === "127.0.0.1" || url.hostname === "localhost";
const address = (text: string | undefined) => (text && URL.canParse(text) ? new URL(text) : null);

export function aiProvider(): AiProvider | null {
  const env = process.env;
  const which = env.AI_PROVIDER?.trim() || "cloudflare";
  const model = env.AI_MODEL?.trim();
  const effort = env.AI_EFFORT?.trim();
  const base = address(env.AI_BASE_URL);

  if (which === "cloudflare") {
    const [accountId, token] = [env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "", env.CLOUDFLARE_AI_TOKEN?.trim() ?? ""];
    const chosen = model || DEFAULT_FREE_MODEL;
    if (!token || !/^[a-f0-9]{32}$/i.test(accountId) || !Object.hasOwn(FREE_MODELS, chosen)) return null;
    const asked = Number(env.AI_FREE_DAILY_NEURONS || 9000);
    // The app stops a little before Cloudflare does, and can never be set above the free plan.
    const dailyNeurons = Number.isFinite(asked) && asked >= 0 ? Math.min(asked, FREE_NEURONS_A_DAY) : 9000;
    return cloudflareProvider({ accountId, token, model: chosen, effort, dailyNeurons, timeoutMs: TIMEOUT_MS, ...(base && isLocal(base) ? { baseUrl: base.href } : {}) });
  }

  if (env.AI_ALLOW_PAID !== "true") return null;
  if (which === "anthropic") return env.ANTHROPIC_API_KEY ? anthropicProvider({ apiKey: env.ANTHROPIC_API_KEY, model: model || DEFAULT_CLAUDE, effort, timeoutMs: TIMEOUT_MS }) : null;
  if (which === "compatible") {
    if (!env.AI_API_KEY || !base || !model) return null;
    if ((base.protocol !== "https:" && !isLocal(base)) || UNSUITABLE.test(base.hostname)) return null;
    return compatibleProvider({ apiKey: env.AI_API_KEY, baseUrl: base.href, model, company: env.AI_COMPANY?.trim() || base.hostname, extra: effort ? { reasoning_effort: effort } : {}, timeoutMs: TIMEOUT_MS });
  }
  return null;
}
