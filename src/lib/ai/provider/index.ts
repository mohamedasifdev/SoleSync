import "server-only";
import { anthropicProvider } from "./anthropic";
import { compatibleProvider } from "./compatible";
import type { AiProvider } from "./types";

/**
 * The AI service this installation uses, from the server's environment, or
 * null while none is set up. One service and one model: when it fails the
 * person is told, and nothing moves to another or a dearer one by itself.
 */

export const DEFAULT_MODEL = "claude-haiku-5-5";
/** For one request to the service. The whole answer has its own limit (engine.ts). */
const TIMEOUT_MS = 45_000;

export function aiProvider(): AiProvider | null {
  const env = process.env;
  const model = env.AI_MODEL?.trim();
  const effort = env.AI_EFFORT?.trim();
  if (env.AI_PROVIDER === "compatible") {
    if (!env.AI_API_KEY || !env.AI_BASE_URL || !model) return null;
    let host: URL;
    try {
      host = new URL(env.AI_BASE_URL);
    } catch {
      return null;
    }
    if (host.protocol !== "https:" && host.hostname !== "127.0.0.1" && host.hostname !== "localhost") return null;
    return compatibleProvider({ apiKey: env.AI_API_KEY, baseUrl: env.AI_BASE_URL, model, effort, company: env.AI_COMPANY?.trim() || host.hostname, timeoutMs: TIMEOUT_MS });
  }
  if (env.AI_PROVIDER && env.AI_PROVIDER !== "anthropic") return null;
  if (!env.ANTHROPIC_API_KEY) return null;
  return anthropicProvider({ apiKey: env.ANTHROPIC_API_KEY, model: model || DEFAULT_MODEL, effort, timeoutMs: TIMEOUT_MS });
}
