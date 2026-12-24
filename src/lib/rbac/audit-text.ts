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
    default:
      return a.action;
  }
}

export function formatActivityTime(iso: string, timeZone = "Asia/Kolkata") {
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone });
}
