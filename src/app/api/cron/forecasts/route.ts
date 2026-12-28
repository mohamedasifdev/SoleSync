import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { runDue } from "@/lib/intelligence/schedule";

/**
 * The daily forecast round, called by the host's scheduler (vercel.json) with
 * the server's CRON_SECRET. Without that secret set, it is closed. Answers
 * with counts only.
 */

export const maxDuration = 60;
const BUDGET_MS = 45_000;

const same = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
const answer = (status: number, body: unknown) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request: NextRequest) {
  const given = request.headers.get("authorization") ?? "";
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16 || !same(given, `Bearer ${secret}`)) return answer(401, { ok: false });
  try {
    return answer(200, { ok: true, ...(await runDue(BUDGET_MS)) });
  } catch (error) {
    console.error("[intelligence] daily round failed", error);
    return answer(500, { ok: false });
  }
}
