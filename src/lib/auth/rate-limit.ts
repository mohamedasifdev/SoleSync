import "server-only";
import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { RateLimit } from "@/models/RateLimit";

type Rule = { limit: number; windowMs: number };

/** Per-action limits. Each action is checked per IP and, where known, per email. */
export const RULES = {
  login: { ip: { limit: 20, windowMs: 15 * 60_000 }, email: { limit: 5, windowMs: 15 * 60_000 } },
  signup: { ip: { limit: 10, windowMs: 60 * 60_000 }, email: { limit: 3, windowMs: 60 * 60_000 } },
  "forgot-password": { ip: { limit: 10, windowMs: 60 * 60_000 }, email: { limit: 3, windowMs: 60 * 60_000 } },
  "resend-verification": { ip: { limit: 10, windowMs: 60 * 60_000 }, email: { limit: 3, windowMs: 60 * 60_000 } },
  "reset-password": { ip: { limit: 10, windowMs: 15 * 60_000 } },
  "verify-email": { ip: { limit: 20, windowMs: 15 * 60_000 } },
  "link-account": { ip: { limit: 10, windowMs: 15 * 60_000 } },
  "logo-upload": { ip: { limit: 20, windowMs: 60 * 60_000 } },
  "product-image": { ip: { limit: 120, windowMs: 60 * 60_000 } },
  "inventory-import": { ip: { limit: 30, windowMs: 60 * 60_000 } },
  // Per person: a busy counter scans a pair every second or so. The per-IP rule covers a whole shop.
  // Offline counters: a large first download is a few hundred requests.
  offline: { ip: { limit: 6000, windowMs: 10 * 60_000 }, email: { limit: 1500, windowMs: 10 * 60_000 } },
  scan: { ip: { limit: 6000, windowMs: 10 * 60_000 }, email: { limit: 1500, windowMs: 10 * 60_000 } },
  // Questions to the assistant: a person's burst. Daily and monthly numbers are in src/lib/ai/usage.ts.
  ai: { ip: { limit: 200, windowMs: 10 * 60_000 }, email: { limit: 20, windowMs: 5 * 60_000 } },
  "ai-read": { ip: { limit: 1500, windowMs: 10 * 60_000 }, email: { limit: 300, windowMs: 10 * 60_000 } },
  // Forecasts calculated by hand: the "email" key is the shop.
  forecast: { ip: { limit: 60, windowMs: 60 * 60_000 }, email: { limit: 12, windowMs: 60 * 60_000 } },
  // Picture search, and preparing the catalogue's pictures in batches: the "email" key is the person.
  visual: { ip: { limit: 1500, windowMs: 10 * 60_000 }, email: { limit: 600, windowMs: 10 * 60_000 } },
  "label-file": { ip: { limit: 200, windowMs: 60 * 60_000 } },
  // Per IP, and per invited email (the "email" key) so one address cannot be flooded.
  invite: { ip: { limit: 30, windowMs: 60 * 60_000 }, email: { limit: 5, windowMs: 60 * 60_000 } },
  "accept-invite": { ip: { limit: 20, windowMs: 15 * 60_000 } },
  // Bills to customers: per counter's IP, and per recipient so one address cannot be flooded.
  "receipt-email": { ip: { limit: 60, windowMs: 60 * 60_000 }, email: { limit: 5, windowMs: 60 * 60_000 } },
  "receipt-file": { ip: { limit: 300, windowMs: 60 * 60_000 } },
  // Customers' links, which need no sign-in. Generous, as many customers can share a mobile network's IP.
  "receipt-view": { ip: { limit: 120, windowMs: 10 * 60_000 } },
  "receipt-download": { ip: { limit: 40, windowMs: 10 * 60_000 } },
} satisfies Record<string, { ip: Rule; email?: Rule }>;

export type RateLimitAction = keyof typeof RULES;

export type RateLimitResult = { ok: true } | { ok: false; retryAfterSeconds: number };

// Emails are hashed so the limiter does not store addresses in plain text.
function keyFor(action: string, kind: string, value: string) {
  return `${action}:${kind}:${createHash("sha256").update(value).digest("hex").slice(0, 32)}`;
}

async function hit(key: string, rule: Rule): Promise<RateLimitResult> {
  const now = Date.now();
  // Start a fresh window if the stored one has passed (TTL cleanup is lazy).
  await RateLimit.deleteOne({ key, expiresAt: { $lte: new Date(now) } });
  const doc = await RateLimit.findOneAndUpdate(
    { key },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(now + rule.windowMs) } },
    { upsert: true, returnDocument: "after" },
  );
  if (doc.count > rule.limit) {
    return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((doc.expiresAt.getTime() - now) / 1000)) };
  }
  return { ok: true };
}

export async function clientIp() {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || h.get("x-real-ip") || "unknown";
}

export async function rateLimit(action: RateLimitAction, email?: string): Promise<RateLimitResult> {
  const rules = RULES[action] as { ip: Rule; email?: Rule };
  const ipResult = await hit(keyFor(action, "ip", await clientIp()), rules.ip);
  if (!ipResult.ok) return ipResult;
  if (email && rules.email) return hit(keyFor(action, "email", email), rules.email);
  return { ok: true };
}

/** Clears the per-email counter, e.g. after a successful login. */
export async function resetRateLimit(action: RateLimitAction, email: string) {
  await RateLimit.deleteOne({ key: keyFor(action, "email", email) });
}

export function retryMessage(seconds: number) {
  const minutes = Math.ceil(seconds / 60);
  return `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}
