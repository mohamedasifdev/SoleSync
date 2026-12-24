import { listBranches } from "@/lib/rbac/branches";
import { authorizeApi, json } from "@/lib/rbac/api";

/** Branches the caller may see in this workspace (owners: all, others: assigned and active). */
export async function GET(_request: Request, { params }: RouteContext<"/api/w/[slug]/branches">) {
  const { slug } = await params;
  const auth = await authorizeApi(slug, "branches.view");
  if ("response" in auth) return auth.response;
  const branches = await listBranches(auth.ctx);
  return json({ branches: branches.map(({ id, name, code, isMain, status }) => ({ id, name, code, isMain, status })) });
}
