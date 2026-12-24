import "server-only";
import { Types } from "mongoose";
import { Branch } from "@/models/Branch";
import { Shop } from "@/models/Shop";
import { ShopMembership } from "@/models/ShopMembership";
import { User } from "@/models/User";
import { audit } from "./audit";
import type { Outcome } from "./team";

/** Platform administration. Super admins see a directory, not shops' business data. */

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export type AdminShopRow = {
  id: string;
  name: string;
  shopCode: string;
  slug: string;
  ownerEmail: string;
  members: number;
  branches: number;
  status: "active" | "suspended";
  createdAt: string;
};

export async function listShops(query = "", limit = 100): Promise<AdminShopRow[]> {
  const q = query.trim().slice(0, 80);
  const filter = q
    ? { onboardingStatus: "completed" as const, $or: [{ "branding.displayName": new RegExp(escapeRegex(q), "i") }, { shopCode: new RegExp(escapeRegex(q), "i") }, { slug: new RegExp(escapeRegex(q), "i") }] }
    : { onboardingStatus: "completed" as const };
  const shops = await Shop.find(filter).select("branding shopCode slug ownerId status createdAt").sort({ createdAt: -1 }).limit(limit).lean();
  const ids = shops.map((s) => s._id);
  const [owners, members, branches] = await Promise.all([
    User.find({ _id: { $in: shops.map((s) => s.ownerId) } }).select("email").lean(),
    ShopMembership.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { shopId: { $in: ids }, status: "active" } }, { $group: { _id: "$shopId", n: { $sum: 1 } } }]),
    Branch.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { shopId: { $in: ids } } }, { $group: { _id: "$shopId", n: { $sum: 1 } } }]),
  ]);
  const emailOf = new Map(owners.map((o) => [String(o._id), o.email]));
  const memberCount = new Map(members.map((m) => [String(m._id), m.n]));
  const branchCount = new Map(branches.map((b) => [String(b._id), b.n]));
  return shops.map((s) => ({
    id: String(s._id),
    name: s.branding?.displayName ?? s.slug,
    shopCode: s.shopCode,
    slug: s.slug,
    ownerEmail: emailOf.get(String(s.ownerId)) ?? "",
    members: memberCount.get(String(s._id)) ?? 0,
    branches: branchCount.get(String(s._id)) ?? 0,
    status: s.status === "suspended" ? "suspended" : "active",
    createdAt: (s.createdAt as Date).toISOString(),
  }));
}

export type AdminUserRow = {
  id: string;
  name: string;
  email: string;
  verified: boolean;
  status: "active" | "suspended";
  platformRole: "user" | "super_admin";
  shops: number;
  createdAt: string;
};

export async function listUsers(query = "", limit = 100): Promise<AdminUserRow[]> {
  const q = query.trim().slice(0, 80);
  const filter = q ? { $or: [{ email: new RegExp(escapeRegex(q), "i") }, { name: new RegExp(escapeRegex(q), "i") }] } : {};
  const users = await User.find(filter).select("name email emailVerified status platformRole createdAt").sort({ createdAt: -1 }).limit(limit).lean();
  const counts = await ShopMembership.aggregate<{ _id: Types.ObjectId; n: number }>([
    { $match: { userId: { $in: users.map((u) => u._id) }, status: "active" } },
    { $group: { _id: "$userId", n: { $sum: 1 } } },
  ]);
  const shopsOf = new Map(counts.map((c) => [String(c._id), c.n]));
  return users.map((u) => ({
    id: String(u._id),
    name: u.name,
    email: u.email,
    verified: Boolean(u.emailVerified),
    status: u.status === "suspended" ? "suspended" : "active",
    platformRole: u.platformRole === "super_admin" ? "super_admin" : "user",
    shops: shopsOf.get(String(u._id)) ?? 0,
    createdAt: (u.createdAt as Date).toISOString(),
  }));
}

export async function setShopStatus(adminId: string, shopId: string, active: boolean): Promise<Outcome> {
  const shop = await Shop.findOneAndUpdate({ _id: new Types.ObjectId(shopId) }, { status: active ? "active" : "suspended" }).select("branding status").lean();
  if (!shop) return { ok: false, message: "Shop not found." };
  const name = shop.branding?.displayName ?? shopId;
  await audit({ shopId: shop._id, actorId: adminId, action: active ? "shop.reactivated" : "shop.suspended", targetType: "shop", targetId: shopId, targetLabel: name });
  return { ok: true, message: active ? `${name} reactivated.` : `${name} suspended. Its members can no longer open it.` };
}

export async function setUserStatus(adminId: string, userId: string, active: boolean): Promise<Outcome> {
  if (adminId === userId) return { ok: false, message: "You cannot suspend your own account." };
  const user = await User.findById(userId).select("email platformRole").lean();
  if (!user) return { ok: false, message: "User not found." };
  if (user.platformRole === "super_admin" && !active) return { ok: false, message: "Remove the super admin role first (from the command line)." };
  // Suspending also revokes every session: the account is signed out everywhere.
  await User.updateOne({ _id: user._id }, active ? { status: "active" } : { status: "suspended", $inc: { sessionVersion: 1 } });
  await audit({ shopId: null, actorId: adminId, action: active ? "user.reactivated" : "user.suspended", targetType: "user", targetId: userId, targetLabel: user.email });
  return { ok: true, message: active ? `${user.email} reactivated.` : `${user.email} suspended and signed out everywhere.` };
}
