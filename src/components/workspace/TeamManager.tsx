"use client";

import { Mail, Pencil, Power, RotateCw, Send, UserPlus, X } from "lucide-react";
import { useState } from "react";
import { inviteMemberAction, resendInvitationAction, revokeInvitationAction, setMemberStatusAction, updateMemberAction } from "@/app/actions/workspace";
import { cn } from "@/lib/cn";
import { GRANTABLE, INVITABLE_ROLES, PERMISSIONS, ROLES, ROLE_LABELS, ROLE_SUMMARY, type Permission, type Role } from "@/lib/rbac/permissions";
import type { InvitationRow, MemberRow } from "@/lib/rbac/team";
import { BranchPicker, Notice, RoleBadge, SelectInput, StatusBadge, TextInput, dangerSmall, primarySmall, secondarySmall, useRunner } from "./ui";

type BranchOption = { id: string; name: string };

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("") || "?";

const branchNames = (ids: string[], branches: BranchOption[]) =>
  ids.map((id) => branches.find((b) => b.id === id)?.name).filter(Boolean).join(", ");

// ---------------------------------------------------------------------------

export function InviteForm({ slug, branches }: { slug: string; branches: BranchOption[] }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("staff");
  const [branchIds, setBranchIds] = useState<string[]>(branches.length === 1 ? [branches[0].id] : []);
  const { pending, result, run } = useRunner();
  const errors = result?.fieldErrors ?? {};

  return (
    <form
      noValidate
      className="card p-5 sm:p-6"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => inviteMemberAction(slug, { email, role, branchIds }), () => setEmail(""));
      }}
    >
      <h2 className="flex items-center gap-2 font-bold text-ink">
        <UserPlus className="size-5 text-forest-800" aria-hidden="true" />
        Invite an employee
      </h2>
      <p className="mt-1 text-sm text-muted">They get an email link that works once and expires in 7 days.</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-[minmax(0,1fr)_14rem]">
        <TextInput label="Email address" name="email" type="email" autoComplete="off" placeholder="name@example.com" value={email} error={errors.email} onChange={(e) => setEmail(e.target.value)} />
        <SelectInput
          label="Role"
          name="role"
          value={role}
          error={errors.role}
          onChange={(e) => setRole(e.target.value as Role)}
          options={INVITABLE_ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
        />
      </div>
      <p className="mt-2 text-xs text-muted">{ROLE_SUMMARY[role]}</p>
      <div className="mt-4">
        <BranchPicker legend="Assign to branches" branches={branches} value={branchIds} onChange={setBranchIds} error={errors.branchIds} />
      </div>
      {result && <Notice result={result} className="mt-4" />}
      <div className="mt-5 flex justify-end">
        <button type="submit" disabled={pending} className={primarySmall}>
          <Send className="size-3.5" aria-hidden="true" />
          {pending ? "Sending…" : "Send invitation"}
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------

export function MemberList({ slug, members, branches, canManage }: { slug: string; members: MemberRow[]; branches: BranchOption[]; canManage: boolean }) {
  return (
    <ul className="divide-y divide-line">
      {members.map((m) => (
        <MemberItem key={m.id} slug={slug} member={m} branches={branches} canManage={canManage} />
      ))}
    </ul>
  );
}

function MemberItem({ slug, member, branches, canManage }: { slug: string; member: MemberRow; branches: BranchOption[]; canManage: boolean }) {
  const [editing, setEditing] = useState(false);
  const [role, setRole] = useState<Role>(member.role);
  const [branchIds, setBranchIds] = useState(member.branchIds);
  const [extra, setExtra] = useState<Permission[]>(member.extraPermissions);
  const { pending, result, run } = useRunner();
  const errors = result?.fieldErrors ?? {};
  const editable = canManage && !member.isYou;

  return (
    <li className={cn("py-4", member.status === "suspended" && "opacity-70")}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-mint-100 text-sm font-bold text-forest-900" aria-hidden="true">
          {initials(member.name)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-ink">
            {member.name}
            {member.isYou && <span className="ms-1.5 text-xs font-medium text-muted">(you)</span>}
          </p>
          <p className="truncate text-sm text-muted">{member.email}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <RoleBadge role={member.role} />
          {member.status === "suspended" && <StatusBadge status="suspended" />}
        </div>
      </div>
      <p className="mt-2 ps-13 text-sm text-ink-soft">
        {member.role === "owner" ? "All branches" : branchNames(member.branchIds, branches) || "No active branch"}
      </p>

      {member.extraPermissions.length > 0 && <p className="mt-1 ps-13 text-sm text-muted">Also allowed: {member.extraPermissions.map((p) => PERMISSIONS[p].toLowerCase()).join("; ")}</p>}

      {editable && !editing && (
        <div className="mt-3 flex flex-wrap gap-2 ps-13">
          {member.status === "active" && (
            <button type="button" onClick={() => setEditing(true)} className={secondarySmall}>
              <Pencil className="size-3.5" aria-hidden="true" />
              Edit role and branches
            </button>
          )}
          {member.status === "active" ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                if (confirm(`Deactivate ${member.name}? They lose access to this shop immediately.`)) run(() => setMemberStatusAction(slug, member.id, false));
              }}
              className={dangerSmall}
            >
              <Power className="size-3.5" aria-hidden="true" />
              Deactivate
            </button>
          ) : (
            <button type="button" disabled={pending} onClick={() => run(() => setMemberStatusAction(slug, member.id, true))} className={secondarySmall}>
              <Power className="size-3.5" aria-hidden="true" />
              Reactivate
            </button>
          )}
        </div>
      )}

      {editing && (
        <form
          noValidate
          className="mt-3 ms-13 rounded-2xl bg-mint-50/60 p-4 ring-1 ring-line"
          onSubmit={(e) => {
            e.preventDefault();
            if (role === "owner" && member.role !== "owner" && !confirm(`Make ${member.name} a shop owner? Owners have full access, including managing the team.`)) return;
            run(() => updateMemberAction(slug, { memberId: member.id, role, branchIds: role === "owner" ? [] : branchIds, extraPermissions: extra.filter((p) => GRANTABLE[role].includes(p)) }), () => setEditing(false));
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <SelectInput
              label="Role"
              name="memberRole"
              className="w-full max-w-xs"
              value={role}
              error={errors.role}
              onChange={(e) => setRole(e.target.value as Role)}
              options={ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
            />
            <button
              type="button"
              onClick={() => {
                setEditing(false);
                setRole(member.role);
                setBranchIds(member.branchIds);
                setExtra(member.extraPermissions);
              }}
              className="flex size-9 items-center justify-center rounded-full text-muted hover:bg-white"
              aria-label="Cancel editing"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
          <p className="mt-2 text-xs text-muted">{ROLE_SUMMARY[role]}</p>
          {role !== "owner" && (
            <div className="mt-3">
              <BranchPicker branches={branches} value={branchIds} onChange={setBranchIds} error={errors.branchIds} />
            </div>
          )}
          {GRANTABLE[role].length > 0 && (
            <fieldset className="mt-4">
              <legend className="text-sm font-semibold text-ink">Also allow</legend>
              {GRANTABLE[role].map((p) => (
                <label key={p} className="mt-1 flex min-h-9 items-center gap-2.5 text-sm text-ink-soft">
                  <input type="checkbox" checked={extra.includes(p)} onChange={(e) => setExtra(e.target.checked ? [...extra, p] : extra.filter((x) => x !== p))} className="size-4 shrink-0 accent-forest-800" />
                  {PERMISSIONS[p]}
                </label>
              ))}
            </fieldset>
          )}
          {result && !result.ok && <Notice result={result} className="mt-3" />}
          <div className="mt-4 flex justify-end">
            <button type="submit" disabled={pending} className={primarySmall}>
              {pending ? "Saving…" : "Save"}
            </button>
          </div>
        </form>
      )}
      {!editing && result && <Notice result={result} className="mt-3 ms-13" />}
    </li>
  );
}

// ---------------------------------------------------------------------------

export function InvitationList({ slug, invitations, branches }: { slug: string; invitations: InvitationRow[]; branches: BranchOption[] }) {
  if (invitations.length === 0) {
    return <p className="py-6 text-center text-sm text-muted">No invitations yet.</p>;
  }
  return (
    <ul className="divide-y divide-line">
      {invitations.map((i) => (
        <InvitationItem key={i.id} slug={slug} invitation={i} branches={branches} />
      ))}
    </ul>
  );
}

const date = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

function InvitationItem({ slug, invitation: i, branches }: { slug: string; invitation: InvitationRow; branches: BranchOption[] }) {
  const { pending, result, run } = useRunner();
  const open = i.status === "pending" || i.status === "expired";
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-white text-muted ring-1 ring-line" aria-hidden="true">
          <Mail className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-ink">{i.email}</p>
          <p className="text-sm text-muted">
            {ROLE_LABELS[i.role]} · {branchNames(i.branchIds, branches) || "No active branch"}
          </p>
        </div>
        <StatusBadge status={i.status} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 ps-13">
        <span className="me-auto text-xs text-muted">
          {i.status === "pending" ? `Sent ${date(i.sentAt)} · expires ${date(i.expiresAt)}` : i.status === "expired" ? `Expired ${date(i.expiresAt)}` : `Sent ${date(i.sentAt)}`}
        </span>
        {open && (
          <button type="button" disabled={pending} onClick={() => run(() => resendInvitationAction(slug, i.id))} className={secondarySmall}>
            <RotateCw className="size-3.5" aria-hidden="true" />
            Resend
          </button>
        )}
        {open && (
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              if (confirm(`Revoke the invitation to ${i.email}? The link stops working.`)) run(() => revokeInvitationAction(slug, i.id));
            }}
            className={dangerSmall}
          >
            Revoke
          </button>
        )}
      </div>
      <Notice result={result} className="mt-2 ms-13" />
    </li>
  );
}
