import "server-only";
import { z } from "zod";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import type { Permission } from "@/lib/rbac/permissions";
import { pagesFor } from "../pages";
import type { ToolSpec } from "../provider/types";
import type { Block } from "../types";
import { businessTools } from "./business";
import { ToolProblem, type Tool } from "./common";
import { otherTools } from "./other";
import { productTools } from "./products";

/**
 * Everything the assistant can look up. A model only ever names a tool from
 * this list with arguments that pass the tool's own schema; the permission is
 * checked again here at the moment of use, whatever the model was offered.
 */

export const TOOLS: readonly Tool[] = [...productTools, ...businessTools, ...otherTools];
const byName = new Map(TOOLS.map((t) => [t.name, t]));
export const toolLabel = (name: string) => byName.get(name)?.label ?? "Looking it up";

/** Characters of one result handed to the model. */
const MAX_RESULT = 7000;
const TIMEOUT_MS = 20_000;

export const toolsFor = (ctx: WorkspaceContext) => TOOLS.filter((t) => t.allowed((p: Permission) => can(ctx, p)));

export function toolSpecs(ctx: WorkspaceContext): ToolSpec[] {
  const pages = pagesFor((p) => can(ctx, p));
  return toolsFor(ctx).map((t) => {
    const schema = z.toJSONSchema(t.input, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
    delete schema.$schema;
    if (t.name === "open_page") schema.properties = { page: { type: "string", enum: pages } };
    return { name: t.name, description: t.about, schema };
  });
}

export type Ran = { ok: boolean; content: string; blocks: Block[]; call: { tool: string; input: Record<string, unknown> } | null };

const refuse = (text: string): Ran => ({ ok: false, content: JSON.stringify({ problem: text }), blocks: [], call: null });

export async function runTool(ctx: WorkspaceContext, name: string, input: unknown): Promise<Ran> {
  const t = byName.get(name);
  if (!t) return refuse("There is no such lookup.");
  if (!t.allowed((p: Permission) => can(ctx, p))) return refuse("This person's role cannot open this information. Say so politely; the shop owner decides who may see it.");
  const parsed = t.input.safeParse(input ?? {});
  if (!parsed.success) return refuse(`The request was not understood: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")}`);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const r = await Promise.race([
      t.run(ctx, parsed.data as never),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ToolProblem("This took too long. Suggest a shorter period or one branch.")), TIMEOUT_MS);
      }),
    ]);
    const content = JSON.stringify(shorten(r.data));
    // Undefined entries are dropped, so the saved call is exactly what would be asked again.
    return { ok: true, content, blocks: r.blocks, call: r.call ? { tool: name, input: JSON.parse(JSON.stringify(r.call)) as Record<string, unknown> } : null };
  } catch (error) {
    if (error instanceof ToolProblem) return refuse(error.message);
    console.error(`[assistant] ${name}`, error);
    return refuse("This information could not be read just now. Say so; do not give figures.");
  } finally {
    clearTimeout(timer);
  }
}

/** Halves the longest list until the result fits, and says so, so nothing is cut in the middle of a number. */
export function shorten(data: unknown): unknown {
  let copy = JSON.parse(JSON.stringify(data)) as unknown;
  for (let i = 0; i < 12 && JSON.stringify(copy).length > MAX_RESULT; i++) {
    let longest: unknown[] | null = null;
    const walk = (v: unknown) => {
      if (Array.isArray(v)) {
        if (v.length > 2 && (!longest || JSON.stringify(v).length > JSON.stringify(longest).length)) longest = v;
        v.forEach(walk);
      } else if (v && typeof v === "object") Object.values(v).forEach(walk);
    };
    walk(copy);
    if (!longest) break;
    (longest as unknown[]).length = Math.ceil((longest as unknown[]).length / 2);
    if (copy && typeof copy === "object" && !Array.isArray(copy)) copy = { ...copy, shortened: "Only part of the list is given here; the person sees more in the card." };
  }
  return copy;
}
