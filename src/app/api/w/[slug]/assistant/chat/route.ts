import { after, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { ANSWER_MS } from "@/lib/ai/engine";
import { ask } from "@/lib/ai/service";
import { AI_ERRORS, MAX_QUESTION, type AiErrorCode, type ChatEvent } from "@/lib/ai/types";
import { rateLimit } from "@/lib/auth/rate-limit";
import { authorize } from "@/lib/rbac/context";

/**
 * One question to the assistant. The answer comes back as lines of JSON while
 * it is written (ChatEvent). The member and shop come from the session and
 * the address; nothing in the body can name another shop, branch or person.
 */

// The answer itself ends after ANSWER_MS; the rest is for saving it.
export const maxDuration = 150;

const body = z
  .strictObject({
    conversationId: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
    question: z.string().trim().min(1).max(MAX_QUESTION).optional(),
    retry: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
    requestId: z.string().regex(/^[A-Za-z0-9-]{16,64}$/),
  })
  .refine((b) => (b.retry ? Boolean(b.conversationId) && !b.question : Boolean(b.question)));

const refuse = (status: number, code: AiErrorCode, message: string = AI_ERRORS[code]) => NextResponse.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: NextRequest, { params }: RouteContext<"/api/w/[slug]/assistant/chat">) {
  const { slug } = await params;
  // A page on another site cannot send JSON here with the member's cookie.
  if (!request.headers.get("content-type")?.startsWith("application/json")) return refuse(415, "failed", "Send JSON.");
  if (Number(request.headers.get("content-length") ?? 0) > 20_000) return refuse(413, "failed", "This question is too long.");
  try {
    const auth = await authorize(slug, "ai.use");
    if (!auth.ok) return refuse(auth.status, auth.status === 403 ? "role" : "not_found", auth.message);
    const { ctx } = auth;
    if (!(await rateLimit("ai", ctx.userId)).ok) return refuse(429, "too_fast");
    const parsed = body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return refuse(400, "empty", `Write a question of up to ${MAX_QUESTION.toLocaleString("en-IN")} characters.`);

    const stop = new AbortController();
    const encoder = new TextEncoder();
    let work: Promise<void> = Promise.resolve();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let open = true;
        const emit = (e: ChatEvent) => {
          if (!open) return;
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
          } catch {
            open = false;
          }
        };
        const reauthorize = async () => {
          const again = await authorize(slug, "ai.use");
          return again.ok && again.ctx.userId === ctx.userId ? again.ctx : null;
        };
        work = ask(parsed.data, { ctx, reauthorize, signal: AbortSignal.any([stop.signal, request.signal, AbortSignal.timeout(ANSWER_MS + 10_000)]), emit })
          .catch((error) => {
            console.error("[assistant] chat", error);
            emit({ type: "error", code: "failed", message: AI_ERRORS.failed });
          })
          .finally(() => {
            open = false;
            try {
              controller.close();
            } catch {
              // The reader has left; the answer so far is saved all the same.
            }
          });
      },
      cancel() {
        stop.abort();
      },
    });
    // Stopping closes the connection; saving what was written still has to finish.
    after(() => work);
    return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no", "X-Content-Type-Options": "nosniff" } });
  } catch (error) {
    console.error("[assistant] chat", error);
    return refuse(500, "failed");
  }
}
