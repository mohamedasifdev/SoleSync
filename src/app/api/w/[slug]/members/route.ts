import { authorizeApi, json } from "@/lib/rbac/api";
import { listMembers } from "@/lib/rbac/team";

/** Team members visible to the caller. Requires members.view (owners and branch managers). */
export async function GET(_request: Request, { params }: RouteContext<"/api/w/[slug]/members">) {
  const { slug } = await params;
  const auth = await authorizeApi(slug, "members.view");
  if ("response" in auth) return auth.response;
  const members = await listMembers(auth.ctx);
  return json({ members: members.map(({ id, name, email, role, status, branchIds }) => ({ id, name, email, role, status, branchIds })) });
}
