import "server-only";
import { Types } from "mongoose";
import { AuditLog } from "@/models/AuditLog";
import { Branch } from "@/models/Branch";
import { ShopMembership } from "@/models/ShopMembership";
import { User } from "@/models/User";
import { audit } from "./audit";
import { branchIdsOf, type WorkspaceContext } from "./context";
import { roleSeesAllBranches } from "./permissions";
import type { Outcome } from "./team";
import type { BranchInput } from "./validation";

const oid = (id: string) => new Types.ObjectId(id);

/** Next free code: BR02, BR03… (MAIN is the onboarding branch). */
async function nextBranchCode(shopId: Types.ObjectId) {
  const count = await Branch.countDocuments({ shopId });
  return `BR${String(count + 1).padStart(2, "0")}`;
}

export async function createBranch(ctx: WorkspaceContext, input: BranchInput): Promise<Outcome> {
  const { name, phone, ...address } = input;
  if (await Branch.exists({ shopId: ctx.shop.id, name: new RegExp(`^${escapeRegex(name)}$`, "i") })) {
    return { ok: false, field: "name", message: "A branch with this name already exists." };
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = attempt === 0 ? await nextBranchCode(ctx.shop.id) : `BR${Math.floor(100 + Math.random() * 900)}`;
    try {
      const branch = await Branch.create({ shopId: ctx.shop.id, name, phone, code, isMain: false, status: "active", address: { ...address, country: "India" } });
      await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "branch.created", targetType: "branch", targetId: String(branch._id), targetLabel: name, details: { code } });
      return { ok: true, message: `${name} (${code}) created.` };
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }
  return { ok: false, message: "Could not create the branch. Try again." };
}

export async function updateBranch(ctx: WorkspaceContext, branchId: string, input: BranchInput): Promise<Outcome> {
  const { name, phone, ...address } = input;
  const branch = await Branch.findOne({ _id: oid(branchId), shopId: ctx.shop.id }).lean();
  if (!branch) return { ok: false, message: "This branch was not found." };
  if (await Branch.exists({ shopId: ctx.shop.id, _id: { $ne: branch._id }, name: new RegExp(`^${escapeRegex(name)}$`, "i") })) {
    return { ok: false, field: "name", message: "A branch with this name already exists." };
  }
  await Branch.updateOne({ _id: branch._id, shopId: ctx.shop.id }, { name, phone, address: { ...address, country: branch.address?.country || "India" } });
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "branch.updated", targetType: "branch", targetId: branchId, targetLabel: name, details: branch.name !== name ? { renamedFrom: branch.name } : undefined });
  return { ok: true, message: "Branch updated." };
}

export async function setBranchStatus(ctx: WorkspaceContext, branchId: string, active: boolean): Promise<Outcome> {
  const branch = await Branch.findOne({ _id: oid(branchId), shopId: ctx.shop.id }).lean();
  if (!branch) return { ok: false, message: "This branch was not found." };
  // The main branch created during onboarding is always kept active.
  if (branch.isMain && !active) return { ok: false, message: "The main branch cannot be deactivated." };
  await Branch.updateOne({ _id: branch._id, shopId: ctx.shop.id }, { status: active ? "active" : "inactive" });
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: active ? "branch.activated" : "branch.deactivated", targetType: "branch", targetId: branchId, targetLabel: branch.name });
  return { ok: true, message: active ? `${branch.name} reactivated.` : `${branch.name} deactivated. Staff assigned only there have lost access to it.` };
}

export type BranchRow = {
  id: string;
  name: string;
  code: string;
  isMain: boolean;
  status: "active" | "inactive";
  phone: string;
  address: { street: string; city: string; district: string; state: string; pincode: string };
  memberCount: number;
};

/** Branches the member can see, with how many active members are assigned (owners count everywhere). */
export async function listBranches(ctx: WorkspaceContext): Promise<BranchRow[]> {
  const filter = roleSeesAllBranches(ctx.role) ? { shopId: ctx.shop.id } : { shopId: ctx.shop.id, _id: { $in: branchIdsOf(ctx) } };
  const branches = await Branch.find(filter).sort({ isMain: -1, name: 1 }).lean();
  const counts = await ShopMembership.aggregate<{ _id: Types.ObjectId; n: number }>([
    { $match: { shopId: ctx.shop.id, status: "active", role: { $ne: "owner" } } },
    { $unwind: "$branchIds" },
    { $group: { _id: "$branchIds", n: { $sum: 1 } } },
  ]);
  const countOf = new Map(counts.map((c) => [String(c._id), c.n]));
  return branches.map((b) => ({
    id: String(b._id),
    name: b.name,
    code: b.code,
    isMain: Boolean(b.isMain),
    status: b.status === "inactive" ? "inactive" : "active",
    phone: b.phone ?? "",
    address: {
      street: b.address?.street ?? "",
      city: b.address?.city ?? "",
      district: b.address?.district ?? "",
      state: b.address?.state ?? "",
      pincode: b.address?.pincode ?? "",
    },
    memberCount: countOf.get(String(b._id)) ?? 0,
  }));
}

export type AuditRow = { id: string; action: string; actor: string; target: string; details: Record<string, unknown> | null; at: string };

export async function listAudit(ctx: WorkspaceContext, limit = 25): Promise<AuditRow[]> {
  const rows = await AuditLog.find({ shopId: ctx.shop.id }).sort({ createdAt: -1 }).limit(limit).lean();
  const actors = await User.find({ _id: { $in: rows.map((r) => r.actorId) } }).select("name").lean();
  const nameOf = new Map(actors.map((a) => [String(a._id), a.name]));
  return rows.map((r) => ({
    id: String(r._id),
    action: r.action,
    actor: nameOf.get(String(r.actorId)) ?? "Someone",
    target: r.targetLabel ?? "",
    details: (r.details as Record<string, unknown> | null) ?? null,
    at: (r.createdAt as Date).toISOString(),
  }));
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
