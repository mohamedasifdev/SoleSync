import type { AuditRow } from "./branches";
import { ROLE_LABELS, isRole } from "./permissions";

/** Plain-language lines for the activity log (Team page, Activity log, dashboard). */

function roleName(value: unknown) {
  return isRole(value) ? ROLE_LABELS[value] : String(value ?? "");
}

export function describeActivity(a: AuditRow) {
  const t = a.target;
  switch (a.action) {
    case "invitation.created":
      return `invited ${t} as ${roleName(a.details?.role)}`;
    case "invitation.resent":
      return `resent the invitation to ${t}`;
    case "invitation.revoked":
      return `revoked the invitation to ${t}`;
    case "invitation.accepted":
      return `joined as ${roleName(a.details?.role)}`;
    case "member.role_changed":
      return `changed ${t} from ${roleName(a.details?.from)} to ${roleName(a.details?.to)}`;
    case "member.branches_changed":
      return `changed the branches of ${t}`;
    case "member.deactivated":
      return `deactivated ${t}`;
    case "member.reactivated":
      return `reactivated ${t}`;
    case "branch.created":
      return `created branch ${t}`;
    case "branch.updated":
      return `updated branch ${t}`;
    case "branch.deactivated":
      return `deactivated branch ${t}`;
    case "branch.activated":
      return `reactivated branch ${t}`;
    case "shop.suspended":
      return "suspended the shop (SoleSync admin)";
    case "shop.reactivated":
      return "reactivated the shop (SoleSync admin)";
    case "product.created":
      return `added product ${t}`;
    case "product.updated":
      return a.details?.prices ? `changed prices of ${t}` : `updated product ${t}`;
    case "product.status_changed":
      return a.details?.to === "archived" ? `archived ${t}` : a.details?.from === "archived" ? `restored ${t}` : `marked ${t} as ${String(a.details?.to ?? "")}`;
    case "product.duplicated":
      return `duplicated a product as ${t}`;
    case "product.deleted":
      return `deleted product ${t}`;
    case "catalog.changed":
      return `${String(a.details?.change ?? "changed")} ${String(a.details?.kind ?? "")} ${t}`.replace(/\s+/g, " ").trim();
    case "stock.transferred":
      return `transferred ${String(a.details?.pairs ?? "")} pairs (${t})`;
    case "stock.imported":
      return `imported ${String(a.details?.products ?? 0)} products from ${t}`;
    case "barcode.changed":
    case "label.changed":
    case "count.changed":
      return `${String(a.details?.change ?? "changed")} ${t}`;
    case "member.permissions_changed":
      return `changed what ${t} may do`;
    case "supplier.changed":
      return `${String(a.details?.change ?? "changed")} supplier ${t}`;
    case "purchase.recorded":
      return `${String(a.details?.change ?? "recorded")} ${t}`;
    case "sale.recorded":
      return `${String(a.details?.change ?? "recorded")} ${t}`;
    case "customer.changed":
      return `${String(a.details?.change ?? "changed")} customer ${t}`;
    case "billing.settings_changed":
      return "changed the billing settings";
    case "receipt.settings_changed":
      return "changed the invoice and receipt settings";
    case "expense.changed":
      return `${String(a.details?.change ?? "changed")} ${t}`;
    case "report.settings_changed":
      return "changed the report settings";
    case "offline.settings_changed":
      return "changed the offline billing settings";
    case "ai.settings_changed":
      return a.details?.change ? `${String(a.details.change)} the AI assistant` : "changed the AI assistant's settings";
    case "intelligence.settings_changed":
      return "changed the retail intelligence settings";
    case "offline.device_changed":
    case "offline.bill_reviewed":
      return `${String(a.details?.change ?? "changed")} ${t}`;
    case "receipt.link_changed":
      return `${String(a.details?.change ?? "changed")} the customer link of ${t}`;
    default:
      return a.action;
  }
}

export function formatActivityTime(iso: string, timeZone = "Asia/Kolkata") {
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone });
}
