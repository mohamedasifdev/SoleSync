import "server-only";
import { NextResponse } from "next/server";
import { authorize, type WorkspaceContext } from "./context";
import type { Permission } from "./permissions";

/**
 * For route handlers: authorizes the request against the workspace slug in
 * the URL and returns either the context or a JSON error response:
 * 401 (no session), 404 (no such workspace, or not a member: the two are
 * indistinguishable on purpose) or 403 (member without the permission, or
 * a suspended shop).
 */
export async function authorizeApi(slug: string, permission: Permission): Promise<{ ctx: WorkspaceContext } | { response: NextResponse }> {
  const result = await authorize(slug, permission);
  if (result.ok) return { ctx: result.ctx };
  const error = result.status === 401 ? "unauthorized" : result.status === 403 ? "forbidden" : "not_found";
  return {
    response: NextResponse.json({ error, message: result.message }, { status: result.status, headers: { "Cache-Control": "no-store" } }),
  };
}

export const json = (data: unknown) => NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
