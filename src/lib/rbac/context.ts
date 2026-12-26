import "server-only";
import { Types } from "mongoose";
import { cookies } from "next/headers";
import { forbidden, notFound } from "next/navigation";
import { cache } from "react";
import { auth } from "@/auth";
import { connectDB } from "@/lib/db";
import { requireUser, type CurrentUser } from "@/lib/auth/session";
import { Branch } from "@/models/Branch";
import { Shop } from "@/models/Shop";
import { ShopMembership } from "@/models/ShopMembership";
import { User } from "@/models/User";
import { isRole, permissionsOf, roleSeesAllBranches, type Permission, type Role } from "./permissions";

/**
 * Tenant authorization. Every workspace page, server action and API route
 * resolves access here, from the database, on every request:
 *
 * - the shop is found by slug, then the signed-in user's own active
 *   membership in it is required (no client-sent shop or user ids);
 * - the shop must be active (super admins can suspend it);
 * - permissions come from the membership's role (permissions.ts);
 * - branch access is computed here, and queries are built from it.
 *
 * Because nothing is cached in the session, a role change, branch change,
 * deactivation or shop suspension applies to the user's very next request.
 */

export type BranchSummary = {
  id: string;
  name: string;
  code: string;
  isMain: boolean;
  status: "active" | "inactive";
};

export type WorkspaceContext = {
  userId: string;
  shop: {
    id: Types.ObjectId;
    slug: string;
    shopCode: string;
    displayName: string;
    accentColor: string;
    logoUrl: string | null;
  };
  membershipId: Types.ObjectId;
  role: Role;
  permissions: ReadonlySet<Permission>;
  /** Branches this member may open. Owners: all (including inactive). Others: assigned and active. */
  branches: BranchSummary[];
  /** The branch the member is working in (cookie preference, validated), or null if none is accessible. */
  currentBranch: BranchSummary | null;
};

export type Denial = { ok: false; status: 401 | 403 | 404; message: string };

const NOT_FOUND: Denial = { ok: false, status: 404, message: "This workspace does not exist or you do not have access to it." };
const SUSPENDED: Denial = { ok: false, status: 403, message: "This workspace has been suspended by SoleSync." };

export const branchCookie = (shopId: Types.ObjectId | string) => `ss_branch_${String(shopId)}`;

async function resolve(userId: string, slug: string): Promise<{ ok: true; ctx: WorkspaceContext } | Denial> {
  if (typeof slug !== "string" || !/^[a-z0-9-]{1,80}$/.test(slug)) return NOT_FOUND;
  await connectDB();

  const shop = await Shop.findOne({ slug, onboardingStatus: "completed" }).select("slug shopCode branding status").lean();
  if (!shop) return NOT_FOUND;
  const membership = await ShopMembership.findOne({ shopId: shop._id, userId, status: "active" }).lean();
  // Not a member: indistinguishable from a workspace that does not exist.
  if (!membership || !isRole(membership.role)) return NOT_FOUND;
  if (shop.status === "suspended") return SUSPENDED;

  const role = membership.role;
  const branchQuery = roleSeesAllBranches(role)
    ? { shopId: shop._id }
    : { shopId: shop._id, _id: { $in: membership.branchIds ?? [] }, status: { $ne: "inactive" as const } };
  const branchDocs = await Branch.find(branchQuery).select("name code isMain status").sort({ isMain: -1, name: 1 }).lean();
  const branches: BranchSummary[] = branchDocs.map((b) => ({
    id: String(b._id),
    name: b.name,
    code: b.code,
    isMain: Boolean(b.isMain),
    status: b.status === "inactive" ? "inactive" : "active",
  }));

  const workable = branches.filter((b) => b.status === "active");
  const preferred = (await cookies()).get(branchCookie(shop._id))?.value;
  const currentBranch = workable.find((b) => b.id === preferred) ?? workable.find((b) => b.isMain) ?? workable[0] ?? null;

  return {
    ok: true,
    ctx: {
      userId,
      shop: {
        id: shop._id,
        slug: shop.slug,
        shopCode: shop.shopCode,
        displayName: shop.branding?.displayName ?? shop.slug,
        accentColor: shop.branding?.accentColor ?? "",
        logoUrl: shop.branding?.logo?.url ?? null,
      },
      membershipId: membership._id,
      role,
      permissions: permissionsOf(role, membership.extraPermissions),
      branches,
      currentBranch,
    },
  };
}

export const can = (ctx: WorkspaceContext, permission: Permission) => ctx.permissions.has(permission);

// ---------------------------------------------------------------------------
// Pages (Server Components)
// ---------------------------------------------------------------------------

/** Per request: a layout and its page share one lookup. */
const loadForPage = cache(async (slug: string) => {
  const user = await requireUser(`/w/${slug}`);
  return { user, result: await resolve(user.id, slug) };
});

/**
 * For pages: redirects to login without a session, 404s for non-members,
 * and renders the access-denied page (403) for a suspended shop or a
 * missing permission.
 */
export async function requireWorkspace(slug: string, permission?: Permission): Promise<{ user: CurrentUser; ctx: WorkspaceContext }> {
  const { user, result } = await loadForPage(slug);
  if (!result.ok) {
    if (result.status === 404) notFound();
    forbidden();
  }
  if (permission && !can(result.ctx, permission)) forbidden();
  return { user, ctx: result.ctx };
}

// ---------------------------------------------------------------------------
// Server actions and route handlers
// ---------------------------------------------------------------------------

/** The signed-in, active user id, or null. Re-reads the account, so suspensions apply at once. */
export async function activeUserId(): Promise<string | null> {
  const session = await auth();
  const id = session?.user?.id;
  if (!id || !Types.ObjectId.isValid(id)) return null;
  await connectDB();
  const user = await User.findById(id).select("status").lean();
  return user && user.status !== "suspended" ? id : null;
}

/**
 * For server actions and API routes: never throws for access problems,
 * returns a denial with the HTTP status to use instead.
 */
export async function authorize(slug: unknown, permission: Permission): Promise<{ ok: true; ctx: WorkspaceContext } | Denial> {
  const userId = await activeUserId();
  if (!userId) return { ok: false, status: 401, message: "Your session has ended. Log in again." };
  const result = await resolve(userId, String(slug ?? ""));
  if (!result.ok) return result;
  if (!can(result.ctx, permission)) return { ok: false, status: 403, message: "You do not have permission to do that." };
  return result;
}

// ---------------------------------------------------------------------------
// Query scoping
// ---------------------------------------------------------------------------

/** Ids of the branches this member may act on. */
export const branchIdsOf = (ctx: WorkspaceContext) => ctx.branches.map((b) => new Types.ObjectId(b.id));

/**
 * A filter on branch-scoped collections (anything with shopId + branchId):
 * always the member's shop, and for non-owners only their branches.
 */
export function branchScope(ctx: WorkspaceContext, field = "branchId") {
  return roleSeesAllBranches(ctx.role) ? { shopId: ctx.shop.id } : { shopId: ctx.shop.id, [field]: { $in: branchIdsOf(ctx) } };
}
