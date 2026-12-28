import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { aiSettings, closedFor, mayUseVoice } from "@/lib/ai/access";
import { navigate } from "@/lib/ai/navigate";
import { findInsights } from "@/lib/ai/insights";
import { figuresAgain, openAssistant } from "@/lib/ai/service";
import { deleteAll, deleteConversation, listConversations, readConversation, renameConversation } from "@/lib/ai/store";
import { AI_ERRORS, type AiErrorCode } from "@/lib/ai/types";
import { rateLimit } from "@/lib/auth/rate-limit";
import { json } from "@/lib/rbac/api";
import { authorize, can, type WorkspaceContext } from "@/lib/rbac/context";

/** Everything around the conversation, one POST each: private, never cached, and none of it reaches the AI service. */

const id = z.string().regex(/^[a-f0-9]{24}$/i);
const schemas = {
  open: z.strictObject({}),
  list: z.strictObject({ q: z.string().max(60).optional(), before: z.string().max(80).optional() }),
  conversation: z.strictObject({ id, before: z.number().int().min(1).optional() }),
  figures: z.strictObject({ id }),
  /** "Open billing", spoken. Answers with a page this member may open, or nothing. */
  navigate: z.strictObject({ words: z.string().trim().min(1).max(200) }),
  insights: z.strictObject({ branch: id.optional() }),
  rename: z.strictObject({ id, title: z.string().trim().min(1, "Give it a name.").max(80, "Use up to 80 characters.") }),
  delete: z.strictObject({ id }),
  clear: z.strictObject({}),
};
type Action = keyof typeof schemas;

const refuse = (status: number, code: AiErrorCode, message: string = AI_ERRORS[code]) => NextResponse.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: NextRequest, { params }: RouteContext<"/api/w/[slug]/assistant/[action]">) {
  const { slug, action } = await params;
  if (!request.headers.get("content-type")?.startsWith("application/json")) return refuse(415, "failed", "Send JSON.");
  if (!Object.hasOwn(schemas, action)) return refuse(404, "not_found", "Not found.");
  try {
    const auth = await authorize(slug, "ai.use");
    if (!auth.ok) return refuse(auth.status, auth.status === 403 ? "role" : "not_found", auth.message);
    const { ctx } = auth;
    if (!(await rateLimit("ai-read", ctx.userId)).ok) return refuse(429, "too_fast");
    const parsed = schemas[action as Action].safeParse(await request.json().catch(() => null));
    if (!parsed.success) return refuse(400, "failed", parsed.error.issues[0]?.message ?? "This request could not be read.");
    // "open" itself says that the assistant is closed. A person can always delete what is theirs.
    if (!["open", "delete", "clear"].includes(action)) {
      const closed = closedFor(ctx, await aiSettings(ctx.shop.id));
      if (closed) return refuse(403, closed);
    }
    return await run(action as Action, ctx, parsed.data as never);
  } catch (error) {
    console.error(`[assistant] ${action}`, error);
    return refuse(500, "failed", "Something went wrong. Try again.");
  }
}

async function run(action: Action, ctx: WorkspaceContext, d: { id: string; q?: string; before?: never; branch?: string; title: string; words: string }) {
  switch (action) {
    case "open":
      return json(await openAssistant(ctx));
    case "list":
      return json(await listConversations(ctx, d));
    case "conversation": {
      const c = await readConversation(ctx, d.id, d.before);
      return c ? json(c) : refuse(404, "not_found");
    }
    case "figures": {
      const r = await figuresAgain(ctx, d.id);
      return r ? json(r) : refuse(404, "not_found", "These figures cannot be shown again.");
    }
    case "navigate":
      if (!mayUseVoice(ctx, await aiSettings(ctx.shop.id))) return refuse(403, "role", "The owner has not opened voice for your role.");
      return json(navigate(ctx, d.words));
    case "insights":
      if (!can(ctx, "reports.all") && !can(ctx, "reports.branch")) return refuse(403, "role", "Your role does not include reports.");
      return json(await findInsights(ctx, d.branch));
    case "rename": {
      const r = await renameConversation(ctx, d.id, d.title);
      return r.ok ? json({ ok: true }) : refuse(404, r.code);
    }
    case "delete": {
      const r = await deleteConversation(ctx, d.id);
      return r.ok ? json({ ok: true }) : refuse(404, r.code);
    }
    case "clear":
      return json(await deleteAll(ctx));
  }
}
