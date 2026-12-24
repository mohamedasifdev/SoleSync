import type { Metadata } from "next";
import { History } from "lucide-react";
import { Suspense } from "react";
import { InvitationList, InviteForm, MemberList } from "@/components/workspace/TeamManager";
import { Container } from "@/components/ui/Container";
import { listAudit, type AuditRow } from "@/lib/rbac/branches";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { ROLE_LABELS, isRole } from "@/lib/rbac/permissions";
import { listInvitations, listMembers } from "@/lib/rbac/team";

export const metadata: Metadata = { title: "Team", robots: { index: false } };

export default function TeamPage({ params }: PageProps<"/w/[slug]/team">) {
  return (
    <main id="main">
      <Container className="py-8 sm:py-10">
        <Suspense fallback={<div className="h-64 animate-pulse rounded-3xl bg-white/70" aria-busy="true" />}>
          <Team params={params} />
        </Suspense>
      </Container>
    </main>
  );
}

async function Team({ params }: Pick<PageProps<"/w/[slug]/team">, "params">) {
  const { slug } = await params;
  // Staff have no team access: this renders the access-denied page for them.
  const { ctx } = await requireWorkspace(slug, "members.view");
  const canManage = can(ctx, "members.manage");
  const [members, invitations, activity] = await Promise.all([
    listMembers(ctx),
    can(ctx, "invitations.manage") ? listInvitations(ctx) : [],
    can(ctx, "audit.view") ? listAudit(ctx) : [],
  ]);
  const branches = ctx.branches.filter((b) => b.status === "active").map((b) => ({ id: b.id, name: b.name }));

  return (
    <>
      <div className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight text-ink">Team</h1>
        <p className="mt-2 max-w-2xl text-muted">
          {canManage
            ? "Invite employees, set their role and the branches they work at. Changes apply on their next click."
            : "People working at your branches."}
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="space-y-6">
          {can(ctx, "invitations.manage") && <InviteForm slug={ctx.shop.slug} branches={branches} />}
          <section className="card p-5 sm:p-6" aria-labelledby="members-title">
            <h2 id="members-title" className="font-bold text-ink">
              Members <span className="font-medium text-muted">({members.length})</span>
            </h2>
            <MemberList slug={ctx.shop.slug} members={members} branches={ctx.branches.map((b) => ({ id: b.id, name: b.name }))} canManage={canManage} />
          </section>
          {can(ctx, "invitations.manage") && (
            <section className="card p-5 sm:p-6" aria-labelledby="invites-title">
              <h2 id="invites-title" className="font-bold text-ink">
                Invitations
              </h2>
              <InvitationList slug={ctx.shop.slug} invitations={invitations} branches={ctx.branches.map((b) => ({ id: b.id, name: b.name }))} />
            </section>
          )}
        </div>
        {can(ctx, "audit.view") && (
          <section className="card self-start p-5 sm:p-6" aria-labelledby="activity-title">
            <h2 id="activity-title" className="flex items-center gap-2 font-bold text-ink">
              <History className="size-4 text-forest-800" aria-hidden="true" />
              Recent activity
            </h2>
            {activity.length === 0 ? (
              <p className="mt-4 text-sm text-muted">Changes to your team and branches will appear here.</p>
            ) : (
              <ol className="mt-4 space-y-3">
                {activity.map((a) => (
                  <li key={a.id} className="text-sm">
                    <p className="text-ink">
                      <span className="font-semibold">{a.actor}</span> {describe(a)}
                    </p>
                    <p className="text-xs text-muted">
                      <time dateTime={a.at}>{new Date(a.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}</time>
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}
      </div>
    </>
  );
}

function roleName(value: unknown) {
  return isRole(value) ? ROLE_LABELS[value] : String(value ?? "");
}

function describe(a: AuditRow) {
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
