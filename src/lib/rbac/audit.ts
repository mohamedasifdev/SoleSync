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
  | "user.reactivated"
  | "product.created"
  | "product.updated"
  | "product.status_changed"
  | "product.duplicated"
  | "product.deleted"
  | "catalog.changed"
  | "stock.transferred"
  | "stock.imported"
  | "barcode.changed"
  | "label.changed"
  | "count.changed"
  | "member.permissions_changed"
  | "supplier.changed"
  | "purchase.recorded"
  | "sale.recorded"
  | "customer.changed"
  | "billing.settings_changed"
  | "receipt.settings_changed"
  | "receipt.link_changed"
  | "expense.changed"
  | "report.settings_changed"
  | "offline.settings_changed"
  | "offline.device_changed"
  | "offline.bill_reviewed"
  | "ai.settings_changed"
  | "intelligence.settings_changed";

/**
 * Records a change. Auditing must never undo the change it describes, so a
 * failure to write is logged and swallowed.
 */
export async function audit(entry: {
  shopId: Types.ObjectId | null;
  actorId: string;
  action: AuditAction;
  targetType: "invitation" | "member" | "branch" | "shop" | "user" | "product" | "catalog" | "label" | "stock" | "supplier" | "purchase" | "sale" | "customer" | "expense" | "device";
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
