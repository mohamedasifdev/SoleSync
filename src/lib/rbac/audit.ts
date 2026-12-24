import "server-only";
import type { Types } from "mongoose";
import { AuditLog } from "@/models/AuditLog";

export type AuditAction =
  | "invitation.created"
  | "invitation.resent"
  | "invitation.revoked"
  | "invitation.accepted"
  | "member.role_changed"
  | "member.branches_changed"
  | "member.deactivated"
  | "member.reactivated"
  | "branch.created"
  | "branch.updated"
  | "branch.deactivated"
  | "branch.activated"
  | "shop.suspended"
  | "shop.reactivated"
  | "user.suspended"
  | "user.reactivated";

/**
 * Records a change. Auditing must never undo the change it describes, so a
 * failure to write is logged and swallowed.
 */
export async function audit(entry: {
  shopId: Types.ObjectId | null;
  actorId: string;
  action: AuditAction;
  targetType: "invitation" | "member" | "branch" | "shop" | "user";
  targetId: string;
  targetLabel?: string;
  details?: Record<string, unknown>;
}) {
  try {
    await AuditLog.create({ ...entry, targetLabel: entry.targetLabel ?? "", details: entry.details ?? null });
  } catch (error) {
    console.error("[audit] could not record", entry.action, error);
  }
}
