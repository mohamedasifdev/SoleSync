import "server-only";
import { forbidden } from "next/navigation";
import { can, requireWorkspace } from "@/lib/rbac/context";

/** The Barcodes & labels pages: for whoever may print labels or manage barcodes. */
export async function requireBarcodes(slug: string) {
  const { ctx } = await requireWorkspace(slug, "inventory.view");
  const access = { manage: can(ctx, "barcodes.manage"), print: can(ctx, "labels.print") };
  if (!access.manage && !access.print) forbidden();
  return { ctx, access };
}
