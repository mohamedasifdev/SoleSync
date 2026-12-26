import "server-only";
import { randomBytes } from "node:crypto";
import { Types } from "mongoose";
import { hashToken } from "@/lib/auth/tokens";
import { rateLimit, retryMessage } from "@/lib/auth/rate-limit";
import { EmailError, sendInvitationEmail, type SendResult } from "@/lib/email";
import { Branch } from "@/models/Branch";
import { Invitation } from "@/models/Invitation";
import { Shop } from "@/models/Shop";
import { ShopMembership } from "@/models/ShopMembership";
import { User } from "@/models/User";
import { audit } from "./audit";
import type { WorkspaceContext } from "./context";
import { GRANTABLE, ROLE_LABELS, isRole, type InvitableRole, type Permission, type Role } from "./permissions";

/**
 * Team management. Callers authorize first (authorize(slug, permission));
 * these functions then only ever touch records of ctx.shop.id, so an id
 * from another shop simply matches nothing.
 */

export const INVITE_DAYS = 7;

/** What the owner is told about the invitation email. Never claims delivery that did not happen. */
function deliveryNote(result: SendResult | EmailError | unknown, email: string, resent = false) {
  if (!(result instanceof EmailError) && (result as SendResult)?.status === "sent") {
    return { ok: true as const, message: `Invitation ${resent ? "resent" : "sent"} to ${email}.` };
  }
  if (!(result instanceof EmailError) && (result as SendResult)?.status === "printed") {
    return { ok: true as const, message: `Invitation saved. Email is not set up in development, so the link was printed in the server console.` };
  }
  const kind = result instanceof EmailError ? result.kind : "unknown";
  const why =
    kind === "rejected"
      ? "the mail server refused this address. Check it, then revoke and invite again."
      : kind === "auth" || kind === "not_configured"
        ? "email is not set up correctly on the server. Ask your SoleSync administrator."
        : kind === "connection" || kind === "temporary"
          ? "the email service could not be reached. Try Resend in a few minutes."
          : "the email could not be sent. Try Resend in a few minutes.";
  return { ok: false as const, message: `${resent ? "The invitation is still valid, but" : "The invitation was saved, but"} ${why}` };
}
const RESEND_COOLDOWN_MS = 60_000;

/** `changed` marks a failure that still altered data (the page should refresh). */
export type Outcome = { ok: true; message?: string } | { ok: false; message: string; field?: string; changed?: boolean };

const oid = (id: string) => new Types.ObjectId(id);

/** Keeps only ids of this shop's active branches. */
async function activeBranchesOf(shopId: Types.ObjectId, ids: string[]) {
  if (ids.length === 0) return [];
  return Branch.find({ shopId, _id: { $in: ids.map(oid) }, status: { $ne: "inactive" } })
    .select("name")
    .lean();
}

async function actorName(actorId: string) {
  return (await User.findById(actorId).select("name").lean())?.name ?? "A SoleSync user";
}

// ---------------------------------------------------------------------------
// Invitations
// ---------------------------------------------------------------------------

export async function inviteMember(
  ctx: WorkspaceContext,
  input: { email: string; role: InvitableRole; branchIds: string[] },
): Promise<Outcome> {
  const branches = await activeBranchesOf(ctx.shop.id, input.branchIds);
  if (branches.length !== input.branchIds.length) return { ok: false, field: "branchIds", message: "Choose active branches of this shop." };

  const limit = await rateLimit("invite", input.email);
  if (!limit.ok) return { ok: false, message: retryMessage(limit.retryAfterSeconds) };

  const existingUser = await User.findOne({ email: input.email }).select("_id").lean();
  if (existingUser) {
    const membership = await ShopMembership.findOne({ shopId: ctx.shop.id, userId: existingUser._id }).select("status").lean();
    if (membership?.status === "active") return { ok: false, field: "email", message: "This person is already a member of the shop." };
    if (membership) return { ok: false, field: "email", message: "This person is a deactivated member. Reactivate them from the team list instead." };
  }

  const raw = randomBytes(32).toString("base64url");
  const fields = {
    role: input.role,
    branchIds: branches.map((b) => b._id),
    tokenHash: hashToken(raw),
    expiresAt: new Date(Date.now() + INVITE_DAYS * 864e5),
    invitedBy: oid(ctx.userId),
    lastSentAt: new Date(),
  };

  const open = await Invitation.findOne({ shopId: ctx.shop.id, email: input.email, status: "pending" });
  let invitationId: Types.ObjectId;
  if (open && open.expiresAt.getTime() > Date.now()) {
    return { ok: false, field: "email", message: "An invitation to this email is already pending. Resend it from the list below." };
  } else if (open) {
    // Expired: renew it rather than keeping two records.
    await Invitation.updateOne({ _id: open._id, status: "pending" }, { $set: fields, $inc: { sendCount: 1 } });
    invitationId = open._id;
  } else {
    try {
      invitationId = (await Invitation.create({ shopId: ctx.shop.id, email: input.email, ...fields }))._id;
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        return { ok: false, field: "email", message: "An invitation to this email is already pending." };
      }
      throw error;
    }
  }

  await audit({
    shopId: ctx.shop.id,
    actorId: ctx.userId,
    action: "invitation.created",
    targetType: "invitation",
    targetId: String(invitationId),
    targetLabel: input.email,
    details: { role: input.role, branches: branches.map((b) => b.name) },
  });

  let delivery: SendResult | unknown;
  try {
    delivery = await sendInvitationEmail({
      to: input.email,
      shopName: ctx.shop.displayName,
      inviterName: await actorName(ctx.userId),
      roleLabel: ROLE_LABELS[input.role],
      branches: branches.map((b) => b.name),
      token: raw,
      expiresInDays: INVITE_DAYS,
    });
  } catch (error) {
    delivery = error;
  }
  const note = deliveryNote(delivery, input.email);
  if (note.ok) return note;
  // The invitation exists but its email failed: report the failure, and let
  // the owner resend at once instead of waiting out the cooldown.
  await Invitation.updateOne({ _id: invitationId }, { lastSentAt: new Date(0) });
  return { ...note, changed: true };
}

export async function resendInvitation(ctx: WorkspaceContext, invitationId: string): Promise<Outcome> {
  const invitation = await Invitation.findOne({ _id: oid(invitationId), shopId: ctx.shop.id, status: "pending" });
  if (!invitation) return { ok: false, message: "This invitation can no longer be resent." };
  if (Date.now() - invitation.lastSentAt.getTime() < RESEND_COOLDOWN_MS) {
    return { ok: false, message: "This invitation was just sent. Wait a minute before resending." };
  }
  const branches = await activeBranchesOf(ctx.shop.id, invitation.branchIds.map(String));
  if (branches.length === 0) return { ok: false, message: "Its branches are no longer active. Revoke it and send a new invitation." };

  // A new token: the previous link stops working.
  const raw = randomBytes(32).toString("base64url");
  const updated = await Invitation.updateOne(
    { _id: invitation._id, status: "pending" },
    {
      $set: { tokenHash: hashToken(raw), expiresAt: new Date(Date.now() + INVITE_DAYS * 864e5), lastSentAt: new Date(), branchIds: branches.map((b) => b._id) },
      $inc: { sendCount: 1 },
    },
  );
  if (updated.modifiedCount === 0) return { ok: false, message: "This invitation can no longer be resent." };

  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "invitation.resent", targetType: "invitation", targetId: invitationId, targetLabel: invitation.email });
  let delivery: SendResult | unknown;
  try {
    delivery = await sendInvitationEmail({
      to: invitation.email,
      shopName: ctx.shop.displayName,
      inviterName: await actorName(ctx.userId),
      roleLabel: ROLE_LABELS[invitation.role as InvitableRole],
      branches: branches.map((b) => b.name),
      token: raw,
      expiresInDays: INVITE_DAYS,
    });
  } catch (error) {
    delivery = error;
  }
  const note = deliveryNote(delivery, invitation.email, true);
  if (!note.ok) {
    // Let the owner retry at once instead of waiting out the cooldown.
    await Invitation.updateOne({ _id: invitation._id }, { lastSentAt: new Date(0) });
    return { ...note, changed: true };
  }
  return note;
}

export async function revokeInvitation(ctx: WorkspaceContext, invitationId: string): Promise<Outcome> {
  const invitation = await Invitation.findOneAndUpdate(
    { _id: oid(invitationId), shopId: ctx.shop.id, status: "pending" },
    { status: "revoked", revokedAt: new Date() },
  ).lean();
  if (!invitation) return { ok: false, message: "This invitation is no longer pending." };
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "invitation.revoked", targetType: "invitation", targetId: invitationId, targetLabel: invitation.email });
  return { ok: true, message: `Invitation to ${invitation.email} revoked.` };
}

export type InvitationPreview =
  | { state: "invalid" | "revoked" | "used" | "expired" | "suspended" }
  | { state: "pending"; shopName: string; email: string; role: Role; branches: string[]; inviter: string; expiresAt: Date };

/** What an invitation link shows. Read-only: nothing is consumed on GET. */
export async function previewInvitation(token: string): Promise<InvitationPreview> {
  if (!token || token.length > 128) return { state: "invalid" };
  const invitation = await Invitation.findOne({ tokenHash: hashToken(token) }).lean();
  if (!invitation) return { state: "invalid" };
  if (invitation.status === "revoked") return { state: "revoked" };
  if (invitation.status === "accepted") return { state: "used" };
  if (invitation.expiresAt.getTime() <= Date.now()) return { state: "expired" };
  const shop = await Shop.findById(invitation.shopId).select("branding status").lean();
  if (!shop) return { state: "invalid" };
  if (shop.status === "suspended") return { state: "suspended" };
  const branches = await activeBranchesOf(invitation.shopId, invitation.branchIds.map(String));
  return {
    state: "pending",
    shopName: shop.branding?.displayName ?? "a shop",
    email: invitation.email,
    role: invitation.role as Role,
    branches: branches.map((b) => b.name),
    inviter: await actorName(String(invitation.invitedBy)),
    expiresAt: invitation.expiresAt,
  };
}

/**
 * Accepts an invitation for the signed-in user. The invitation must be
 * pending, unexpired and addressed to the user's own (verified) email. It is
 * claimed atomically, so a link works exactly once.
 */
export async function acceptInvitation(userId: string, token: string): Promise<{ ok: true; slug: string } | { ok: false; message: string }> {
  const limit = await rateLimit("accept-invite");
  if (!limit.ok) return { ok: false, message: retryMessage(limit.retryAfterSeconds) };

  const user = await User.findById(userId).select("email emailVerified status").lean();
  if (!user || user.status === "suspended" || !user.emailVerified) return { ok: false, message: "Your account cannot accept invitations right now." };

  const preview = await previewInvitation(token);
  if (preview.state !== "pending") return { ok: false, message: "This invitation is no longer valid. Ask the shop owner to send a new one." };
  if (preview.email !== user.email) {
    return { ok: false, message: `This invitation was sent to ${preview.email}. Sign in with that email address to accept it.` };
  }

  const invitation = await Invitation.findOneAndUpdate(
    { tokenHash: hashToken(token), status: "pending", expiresAt: { $gt: new Date() }, email: user.email },
    { status: "accepted", acceptedBy: user._id, acceptedAt: new Date() },
    { returnDocument: "after" },
  ).lean();
  if (!invitation) return { ok: false, message: "This invitation was already used." };

  const shop = await Shop.findById(invitation.shopId).select("slug").lean();
  if (!shop) return { ok: false, message: "This shop no longer exists." };
  const branches = await activeBranchesOf(invitation.shopId, invitation.branchIds.map(String));

  const existing = await ShopMembership.findOne({ shopId: invitation.shopId, userId: user._id }).lean();
  if (existing?.status === "active") {
    // Already a member (possibly with more access): never downgrade through an invitation.
  } else if (existing) {
    await ShopMembership.updateOne(
      { _id: existing._id },
      { role: invitation.role, branchIds: branches.map((b) => b._id), status: "active", invitedBy: invitation.invitedBy },
    );
  } else {
    try {
      await ShopMembership.create({
        shopId: invitation.shopId,
        userId: user._id,
        role: invitation.role,
        branchIds: branches.map((b) => b._id),
        status: "active",
        invitedBy: invitation.invitedBy,
      });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }
  await User.updateOne({ _id: user._id }, { onboardingCompleted: true });
  await audit({
    shopId: invitation.shopId,
    actorId: userId,
    action: "invitation.accepted",
    targetType: "invitation",
    targetId: String(invitation._id),
    targetLabel: invitation.email,
    details: { role: invitation.role },
  });
  return { ok: true, slug: shop.slug };
}

/** Pending invitations addressed to this email, for the onboarding page. */
export async function pendingInvitationsFor(email: string) {
  const invitations = await Invitation.find({ email, status: "pending", expiresAt: { $gt: new Date() } }).select("shopId role").lean();
  if (invitations.length === 0) return [];
  const shops = await Shop.find({ _id: { $in: invitations.map((i) => i.shopId) }, status: { $ne: "suspended" } }).select("branding").lean();
  const name = new Map(shops.map((s) => [String(s._id), s.branding?.displayName ?? "a shop"]));
  return invitations.filter((i) => name.has(String(i.shopId))).map((i) => ({ shopName: name.get(String(i.shopId))!, role: i.role as Role }));
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

const activeOwnerCount = (shopId: Types.ObjectId) => ShopMembership.countDocuments({ shopId, role: "owner", status: "active" });

export async function updateMember(ctx: WorkspaceContext, input: { memberId: string; role: Role; branchIds: string[]; extraPermissions?: string[] }): Promise<Outcome> {
  const member = await ShopMembership.findOne({ _id: oid(input.memberId), shopId: ctx.shop.id }).lean();
  if (!member || !isRole(member.role)) return { ok: false, message: "This member was not found." };

  const branchIds = input.role === "owner" ? [] : (await activeBranchesOf(ctx.shop.id, input.branchIds)).map((b) => b._id);
  if (input.role !== "owner" && branchIds.length !== input.branchIds.length) {
    return { ok: false, field: "branchIds", message: "Choose active branches of this shop." };
  }

  const allowed = GRANTABLE[input.role] as readonly string[];
  const before = (member.extraPermissions ?? []).filter((p) => (GRANTABLE[member.role as Role] as readonly string[]).includes(p));
  const extraPermissions = allowed.filter((p) => (input.extraPermissions ?? before).includes(p));

  const demotingOwner = member.role === "owner" && input.role !== "owner";
  if (demotingOwner && member.status === "active" && (await activeOwnerCount(ctx.shop.id)) <= 1) {
    return { ok: false, field: "role", message: "A shop needs at least one owner. Make someone else an owner first." };
  }

  // Conditional on the role we read, so two concurrent edits cannot both apply blindly.
  const result = await ShopMembership.updateOne({ _id: member._id, shopId: ctx.shop.id, role: member.role }, { role: input.role, branchIds, extraPermissions });
  if (result.matchedCount === 0) return { ok: false, message: "This member changed in the meantime. Reload and try again." };

  // Two owners demoting each other at the same moment: undo if no owner is left.
  if (demotingOwner && (await activeOwnerCount(ctx.shop.id)) === 0) {
    await ShopMembership.updateOne({ _id: member._id }, { role: member.role, branchIds: member.branchIds, extraPermissions: member.extraPermissions ?? [] });
    return { ok: false, field: "role", message: "A shop needs at least one owner." };
  }

  const user = await User.findById(member.userId).select("email").lean();
  const label = user?.email ?? String(member.userId);
  if (member.role !== input.role) {
    await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "member.role_changed", targetType: "member", targetId: input.memberId, targetLabel: label, details: { from: member.role, to: input.role } });
  }
  const branchesBefore = (member.branchIds ?? []).map(String).sort().join(",");
  const after = branchIds.map(String).sort().join(",");
  if (branchesBefore !== after) {
    await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "member.branches_changed", targetType: "member", targetId: input.memberId, targetLabel: label, details: { from: member.branchIds?.map(String) ?? [], to: branchIds.map(String) } });
  }
  if ([...before].sort().join() !== [...extraPermissions].sort().join()) {
    await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "member.permissions_changed", targetType: "member", targetId: input.memberId, targetLabel: label, details: { from: before, to: extraPermissions } });
  }
  return { ok: true, message: "Member updated." };
}

export async function setMemberStatus(ctx: WorkspaceContext, memberId: string, active: boolean): Promise<Outcome> {
  const member = await ShopMembership.findOne({ _id: oid(memberId), shopId: ctx.shop.id }).lean();
  if (!member) return { ok: false, message: "This member was not found." };
  if (String(member.userId) === ctx.userId) return { ok: false, message: "You cannot deactivate yourself." };
  const status = active ? "active" : "suspended";
  if (member.status === status) return { ok: true };

  if (!active && member.role === "owner" && (await activeOwnerCount(ctx.shop.id)) <= 1) {
    return { ok: false, message: "A shop needs at least one active owner." };
  }
  await ShopMembership.updateOne({ _id: member._id, shopId: ctx.shop.id }, { status });
  if (!active && member.role === "owner" && (await activeOwnerCount(ctx.shop.id)) === 0) {
    await ShopMembership.updateOne({ _id: member._id }, { status: "active" });
    return { ok: false, message: "A shop needs at least one active owner." };
  }

  const user = await User.findById(member.userId).select("email").lean();
  await audit({
    shopId: ctx.shop.id,
    actorId: ctx.userId,
    action: active ? "member.reactivated" : "member.deactivated",
    targetType: "member",
    targetId: memberId,
    targetLabel: user?.email ?? "",
  });
  return { ok: true, message: active ? "Member reactivated." : "Member deactivated. Their access ended immediately." };
}

// ---------------------------------------------------------------------------
// Reads for the team page
// ---------------------------------------------------------------------------

export type MemberRow = {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: Role;
  status: "active" | "suspended";
  branchIds: string[];
  extraPermissions: Permission[];
  isYou: boolean;
};

/** Owners see everyone. Managers see members who share one of their branches. */
export async function listMembers(ctx: WorkspaceContext): Promise<MemberRow[]> {
  const filter =
    ctx.role === "owner"
      ? { shopId: ctx.shop.id }
      : { shopId: ctx.shop.id, $or: [{ branchIds: { $in: ctx.branches.map((b) => oid(b.id)) } }, { _id: ctx.membershipId }] };
  const members = await ShopMembership.find(filter).sort({ createdAt: 1 }).lean();
  const users = await User.find({ _id: { $in: members.map((m) => m.userId) } }).select("name email").lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  const order: Record<string, number> = { owner: 0, manager: 1, staff: 2 };
  return members
    .filter((m) => isRole(m.role))
    .map((m) => ({
      id: String(m._id),
      userId: String(m.userId),
      name: byId.get(String(m.userId))?.name ?? "Unknown",
      email: byId.get(String(m.userId))?.email ?? "",
      role: m.role as Role,
      status: m.status === "suspended" ? ("suspended" as const) : ("active" as const),
      branchIds: (m.branchIds ?? []).map(String),
      extraPermissions: GRANTABLE[m.role as Role].filter((p) => (m.extraPermissions ?? []).includes(p)),
      isYou: String(m.userId) === ctx.userId,
    }))
    .sort((a, b) => order[a.role] - order[b.role] || a.name.localeCompare(b.name));
}

export type InvitationRow = {
  id: string;
  email: string;
  role: Role;
  branchIds: string[];
  status: "pending" | "expired" | "accepted" | "revoked";
  expiresAt: string;
  sentAt: string;
};

export async function listInvitations(ctx: WorkspaceContext): Promise<InvitationRow[]> {
  const since = new Date(Date.now() - 30 * 864e5);
  const invitations = await Invitation.find({ shopId: ctx.shop.id, $or: [{ status: "pending" }, { updatedAt: { $gte: since } }] })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
  const now = Date.now();
  return invitations.map((i) => ({
    id: String(i._id),
    email: i.email,
    role: i.role as Role,
    branchIds: i.branchIds.map(String),
    status: i.status === "pending" && i.expiresAt.getTime() <= now ? "expired" : (i.status as InvitationRow["status"]),
    expiresAt: i.expiresAt.toISOString(),
    sentAt: i.lastSentAt.toISOString(),
  }));
}
