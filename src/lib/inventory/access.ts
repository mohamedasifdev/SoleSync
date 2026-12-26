import "server-only";
import { can, type WorkspaceContext } from "@/lib/rbac/context";

/** Which inventory sections this member sees. Each page still checks for itself. */
export const inventoryAccess = (ctx: WorkspaceContext) => ({ transfers: can(ctx, "inventory.transfer") || can(ctx, "inventory.manage"), scan: true, counts: can(ctx, "counts.manage") || can(ctx, "counts.approve") });
