"use client";

import { Building2, MapPin, Pencil, Phone, Plus, Power, Users, X } from "lucide-react";
import { useState } from "react";
import { createBranchAction, setBranchStatusAction, updateBranchAction } from "@/app/actions/workspace";
import { cn } from "@/lib/cn";
import type { BranchRow } from "@/lib/rbac/branches";
import { cityLine, formatMobile } from "@/lib/shop/branding";
import { INDIAN_STATES } from "@/lib/shop/constants";
import { Notice, SelectInput, StatusBadge, TextInput, dangerSmall, primarySmall, secondarySmall, useRunner } from "./ui";

type FormValues = { name: string; phone: string; street: string; city: string; district: string; state: string; pincode: string };

const EMPTY: FormValues = { name: "", phone: "", street: "", city: "", district: "", state: "", pincode: "" };
const STATE_OPTIONS = [{ value: "", label: "Choose state" }, ...INDIAN_STATES.map((s) => ({ value: s, label: s }))];

/** Branch list. Management controls render only for owners, and the server re-checks every change. */
export function BranchManager({ slug, branches, canManage, defaults }: { slug: string; branches: BranchRow[]; canManage: boolean; defaults: Partial<FormValues> }) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-6">
      {canManage && (
        <div>
          {adding ? (
            <BranchForm
              slug={slug}
              title="Add a branch"
              initial={{ ...EMPTY, state: defaults.state ?? "", district: defaults.district ?? "", city: defaults.city ?? "" }}
              onDone={() => setAdding(false)}
            />
          ) : (
            <button type="button" onClick={() => setAdding(true)} className={primarySmall}>
              <Plus className="size-4" aria-hidden="true" />
              Add branch
            </button>
          )}
        </div>
      )}
      <ul className="grid gap-4 md:grid-cols-2">
        {branches.map((b) => (
          <BranchCard key={b.id} slug={slug} branch={b} canManage={canManage} />
        ))}
      </ul>
    </div>
  );
}

function BranchCard({ slug, branch, canManage }: { slug: string; branch: BranchRow; canManage: boolean }) {
  const [editing, setEditing] = useState(false);
  const { pending, result, run } = useRunner();

  if (editing) {
    return (
      <li className="md:col-span-2">
        <BranchForm
          slug={slug}
          branchId={branch.id}
          title={`Edit ${branch.name}`}
          initial={{ name: branch.name, phone: branch.phone.replace(/^\+91/, ""), ...branch.address }}
          onDone={() => setEditing(false)}
        />
      </li>
    );
  }

  return (
    <li className={cn("card flex flex-col p-5 sm:p-6", branch.status === "inactive" && "opacity-75")}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-mint-100 text-forest-900">
            <Building2 className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 className="truncate font-bold text-ink">{branch.name}</h3>
            <p className="text-xs text-muted">
              {branch.code}
              {branch.isMain && " · Main branch"}
            </p>
          </div>
        </div>
        <StatusBadge status={branch.status} />
      </div>
      <dl className="mt-4 space-y-2 text-sm text-ink-soft">
        <div className="flex items-start gap-2">
          <dt className="sr-only">Address</dt>
          <MapPin className="mt-0.5 size-4 shrink-0 text-muted" aria-hidden="true" />
          <dd>
            {branch.address.street}
            {branch.address.street && <br />}
            {cityLine(branch.address.city, branch.address.district)} {branch.address.pincode}
          </dd>
        </div>
        {branch.phone && (
          <div className="flex items-center gap-2">
            <dt className="sr-only">Phone</dt>
            <Phone className="size-4 shrink-0 text-muted" aria-hidden="true" />
            <dd>{formatMobile(branch.phone)}</dd>
          </div>
        )}
        <div className="flex items-center gap-2">
          <dt className="sr-only">Team</dt>
          <Users className="size-4 shrink-0 text-muted" aria-hidden="true" />
          <dd>
            {branch.memberCount} {branch.memberCount === 1 ? "employee" : "employees"} assigned
          </dd>
        </div>
      </dl>
      {canManage && (
        <div className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
          <button type="button" onClick={() => setEditing(true)} className={secondarySmall}>
            <Pencil className="size-3.5" aria-hidden="true" />
            Edit
          </button>
          {!branch.isMain &&
            (branch.status === "active" ? (
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  if (confirm(`Deactivate ${branch.name}? Employees assigned only to this branch lose access to it.`)) run(() => setBranchStatusAction(slug, branch.id, false));
                }}
                className={dangerSmall}
              >
                <Power className="size-3.5" aria-hidden="true" />
                Deactivate
              </button>
            ) : (
              <button type="button" disabled={pending} onClick={() => run(() => setBranchStatusAction(slug, branch.id, true))} className={secondarySmall}>
                <Power className="size-3.5" aria-hidden="true" />
                Reactivate
              </button>
            ))}
          {branch.isMain && <span className="self-center text-xs text-muted">The main branch stays active.</span>}
        </div>
      )}
      <Notice result={result} className="mt-3" />
    </li>
  );
}

function BranchForm({ slug, branchId, title, initial, onDone }: { slug: string; branchId?: string; title: string; initial: FormValues; onDone: () => void }) {
  const [values, setValues] = useState(initial);
  const { pending, result, run } = useRunner();
  const errors = result?.fieldErrors ?? {};
  const bind = (key: keyof FormValues) => ({
    name: key,
    value: values[key],
    error: errors[key],
    onChange: (e: { target: { value: string } }) => setValues((v) => ({ ...v, [key]: e.target.value })),
  });

  return (
    <form
      className="card p-5 sm:p-6"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        run(() => (branchId ? updateBranchAction(slug, branchId, values) : createBranchAction(slug, values)), onDone);
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-bold text-ink">{title}</h3>
        <button type="button" onClick={onDone} className="flex size-9 items-center justify-center rounded-full text-muted hover:bg-mint-50" aria-label="Cancel">
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <TextInput label="Branch name" placeholder="Anna Nagar" autoFocus {...bind("name")} />
        <TextInput label="Phone (optional)" type="tel" inputMode="tel" placeholder="98765 43210" {...bind("phone")} />
        <TextInput label="Street address" className="sm:col-span-2" {...bind("street")} />
        <TextInput label="City or town" {...bind("city")} />
        <TextInput label="District" {...bind("district")} />
        <SelectInput label="State" options={STATE_OPTIONS} {...bind("state")} />
        <TextInput label="PIN code" inputMode="numeric" maxLength={6} {...bind("pincode")} />
      </div>
      {result && !result.ok && <Notice result={result} className="mt-4" />}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={onDone} className={secondarySmall}>
          Cancel
        </button>
        <button type="submit" disabled={pending} className={primarySmall}>
          {pending ? "Saving…" : branchId ? "Save changes" : "Create branch"}
        </button>
      </div>
    </form>
  );
}
