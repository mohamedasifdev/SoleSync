import { connection } from "next/server";

/** Answers "can this browser reach SoleSync, and what time is it?". Says nothing about anyone and touches no data. */
export async function GET() {
  await connection();
  return new Response(JSON.stringify({ ok: true, now: Date.now() }), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
