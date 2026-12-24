import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth/session";
import { findUserWorkspace } from "@/lib/shop/workspace";

export const metadata: Metadata = { title: "Workspace", robots: { index: false } };

/** Sends a signed-in user to their own workspace, or to shop setup if they have none. */
export default function WorkspaceIndexPage() {
  return (
    <Suspense fallback={<p className="p-8 text-center text-sm text-muted">Opening your workspace…</p>}>
      <OpenWorkspace />
    </Suspense>
  );
}

async function OpenWorkspace(): Promise<never> {
  const user = await requireUser("/workspace");
  const workspace = await findUserWorkspace(user.id);
  redirect(workspace ? `/w/${workspace.slug}` : "/onboarding");
}
