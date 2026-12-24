"use server";

import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { createBranch, setBranchStatus, updateBranch } from "@/lib/rbac/branches";
import { activeUserId, authorize, branchCookie, type Denial } from "@/lib/rbac/context";
import type { Permission } from "@/lib/rbac/permissions";
import { acceptInvitation, inviteMember, resendInvitation, revokeInvitation, setMemberStatus, updateMember, type Outcome } from "@/lib/rbac/team";
import { branchSchema, inviteSchema, memberUpdateSchema, objectId } from "@/lib/rbac/validation";
import { fieldErrors } from "@/lib/shop/validation";

/**
 * Workspace server actions. Each one authorizes from the session and the
 * workspace slug (never a client-sent shop id), validates its input, and
 * only then calls the team/branch logic, which is scoped to that shop.
 */

export type ActionResult = { ok: boolean; message?: string; fieldErrors?: Record<string, string | undefined> };

const FAILED: ActionResult = { ok: false, message: "Something went wrong. Please try again." };

function denied(d: Denial): ActionResult {
  return { ok: false, message: d.message };
}

function fromOutcome(o: Outcome): ActionResult {
  if (o.ok) {
    refresh();
    return { ok: true, message: o.message };
  }
  if (o.changed) refresh();
  return o.field ? { ok: false, fieldErrors: { [o.field]: o.message } } : { ok: false, message: o.message };
}

/** Authorize, parse, run; turns unexpected errors into a generic message. */
async function run<T>(
  slug: unknown,
  permission: Permission,
  schema: z.ZodType<T>,
  input: unknown,
  op: (ctx: Extract<Awaited<ReturnType<typeof authorize>>, { ok: true }>["ctx"], data: T) => Promise<Outcome>,
): Promise<ActionResult> {
  try {
    await connectDB();
    const auth = await authorize(slug, permission);
    if (!auth.ok) return denied(auth);
    const parsed = schema.safeParse(input);
    if (!parsed.success) return { ok: false, fieldErrors: fieldErrors(parsed.error), message: "Check the highlighted fields." };
    return fromOutcome(await op(auth.ctx, parsed.data));
  } catch (error) {
    console.error("[workspace action]", error);
    return FAILED;
  }
}

// --- Invitations -------------------------------------------------------------

export async function inviteMemberAction(slug: string, input: unknown) {
  return run(slug, "invitations.manage", inviteSchema, input, inviteMember);
}

export async function resendInvitationAction(slug: string, invitationId: string) {
  return run(slug, "invitations.manage", objectId, invitationId, resendInvitation);
}

export async function revokeInvitationAction(slug: string, invitationId: string) {
  return run(slug, "invitations.manage", objectId, invitationId, revokeInvitation);
}

/** Accepting needs no workspace permission: the invitation itself, for the user's own email, is the grant. */
export async function acceptInvitationAction(token: string): Promise<ActionResult> {
  const userId = await activeUserId();
  if (!userId) redirect(`/login?callbackUrl=${encodeURIComponent(`/invite?token=${token}`)}`);
  let slug: string;
  try {
    await connectDB();
    const result = await acceptInvitation(userId, String(token ?? ""));
    if (!result.ok) return { ok: false, message: result.message };
    slug = result.slug;
  } catch (error) {
    console.error("[invite] accept failed", error);
    return FAILED;
  }
  redirect(`/w/${slug}?joined=1`);
}

// --- Members -----------------------------------------------------------------

export async function updateMemberAction(slug: string, input: unknown) {
  return run(slug, "members.manage", memberUpdateSchema, input, updateMember);
}

export async function setMemberStatusAction(slug: string, memberId: string, active: boolean) {
  return run(slug, "members.manage", z.object({ id: objectId, active: z.boolean() }), { id: memberId, active }, (ctx, d) =>
    setMemberStatus(ctx, d.id, d.active),
  );
}

// --- Branches ----------------------------------------------------------------

export async function createBranchAction(slug: string, input: unknown) {
  return run(slug, "branches.manage", branchSchema, input, createBranch);
}

export async function updateBranchAction(slug: string, branchId: string, input: unknown) {
  return run(slug, "branches.manage", z.object({ id: objectId, data: branchSchema }), { id: branchId, data: input }, (ctx, d) =>
    updateBranch(ctx, d.id, d.data),
  );
}

export async function setBranchStatusAction(slug: string, branchId: string, active: boolean) {
  return run(slug, "branches.manage", z.object({ id: objectId, active: z.boolean() }), { id: branchId, active }, (ctx, d) =>
    setBranchStatus(ctx, d.id, d.active),
  );
}

/** Switches the working branch. Only a branch the member may open is accepted. */
export async function selectBranchAction(slug: string, branchId: string): Promise<ActionResult> {
  try {
    await connectDB();
    const auth = await authorize(slug, "branches.view");
    if (!auth.ok) return denied(auth);
    const branch = auth.ctx.branches.find((b) => b.id === branchId && b.status === "active");
    if (!branch) return { ok: false, message: "You do not have access to that branch." };
    (await cookies()).set(branchCookie(auth.ctx.shop.id), branch.id, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 180,
    });
    refresh();
    return { ok: true, message: `Switched to ${branch.name}.` };
  } catch (error) {
    console.error("[workspace action] select branch", error);
    return FAILED;
  }
}
