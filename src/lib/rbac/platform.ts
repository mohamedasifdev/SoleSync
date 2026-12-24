import "server-only";
import { forbidden } from "next/navigation";
import { requireUser, type CurrentUser } from "@/lib/auth/session";
import { activeUserId } from "./context";
import { connectDB } from "@/lib/db";
import { User } from "@/models/User";

/**
 * Platform administration. Separate from shop roles: being a super admin
 * gives no access to a shop's workspace, and being a shop owner gives no
 * platform access.
 */
export async function requireSuperAdmin(): Promise<CurrentUser> {
  const user = await requireUser("/admin");
  if (user.platformRole !== "super_admin") forbidden();
  return user;
}

/** For server actions: the super admin's id, or null. */
export async function superAdminId(): Promise<string | null> {
  const id = await activeUserId();
  if (!id) return null;
  await connectDB();
  const user = await User.findById(id).select("platformRole").lean();
  return user?.platformRole === "super_admin" ? id : null;
}
