"use client";

import { useState, type FormEvent } from "react";
import { saveOfflineSettingsAction, type OfflineResult } from "@/app/actions/offline";
import { SubmitButton } from "@/components/purchases/controls";
import { Notice, SelectInput, TextInput } from "@/components/workspace/ui";
import { CACHE_AGES, LIFETIMES, SHARES, type OfflineSettings } from "@/lib/offline/shared";
import { PAY_METHODS } from "@/lib/sales/constants";

const hours = (list: readonly number[]) => list.map((h) => ({ value: String(h), label: h % 24 ? `${h} hours` : h === 24 ? "24 hours" : `${h / 24} days` }));

export function OfflineSettingsForm({ slug, initial }: { slug: string; initial: OfflineSettings }) {
  const [s, setS] = useState({ ...initial, maxPending: String(initial.maxPending) });
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<OfflineResult | null>(null);
  const set = (part: Partial<typeof s>) => {
    setResult(null);
    setS((p) => ({ ...p, ...part }));
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setPending(true);
    try {
      setResult(await saveOfflineSettingsAction(slug, s));
    } catch {
      setResult({ ok: false, message: "We couldn't reach the server. Try again." });
    }
    setPending(false);
  };
  const check = (key: "enabled" | "requireApproval", label: string, hint: string) => (
    <label className="flex cursor-pointer items-start gap-3 py-2">
      <input type="checkbox" checked={s[key]} onChange={(e) => set({ [key]: e.target.checked })} className="mt-0.5 size-5 shrink-0 accent-forest-900" />
      <span className="text-sm">
        <span className="font-semibold text-ink">{label}</span>
        <span className="block text-muted">{hint}</span>
      </span>
    </label>
  );
  return (
    <form onSubmit={save} noValidate className="card grid gap-5 p-5 sm:p-6" aria-labelledby="offline-rules">
      <div>
        <h2 id="offline-rules" className="font-bold text-ink">
          Rules
        </h2>
        {check("enabled", "Allow billing without internet", "On counters that were prepared while online. You and managers can prepare one; cashiers need the permission on the Team page.")}
        {check("requireApproval", "Approve each new counter first", "Managers and cashiers wait for you before their device works offline.")}
      </div>
      {s.enabled && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectInput label="A counter may work without internet for" value={String(s.lifetimeHours)} onChange={(e) => set({ lifetimeHours: Number(e.target.value) })} options={hours(LIFETIMES)} />
            <SelectInput label="Prices and stock may be at most this old" value={String(s.maxCacheHours)} onChange={(e) => set({ maxCacheHours: Number(e.target.value) })} options={hours(CACHE_AGES)} />
            <TextInput label="Bills a counter may hold before it must connect" inputMode="numeric" value={s.maxPending} onChange={(e) => set({ maxPending: e.target.value })} error={result?.fieldErrors?.maxPending} />
            <SelectInput label="Share of each size set aside for offline counters" value={String(s.allocationPercent)} onChange={(e) => set({ allocationPercent: Number(e.target.value) })} options={SHARES.map((n) => ({ value: String(n), label: `${n}%` }))} />
          </div>
          <p className="text-sm text-muted">Set-aside pairs are divided between the branch&apos;s counters. Only the counter that has a pair can sell it offline, so the same pair is never sold twice. A larger share lets counters sell more offline and leaves less for everyone else.</p>
          <fieldset>
            <legend className="text-sm font-semibold text-ink">Payments allowed offline</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {PAY_METHODS.map((m) => (
                <label key={m.value} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-xl px-3 text-sm font-semibold text-ink ring-1 ring-line has-checked:bg-mint-50 has-checked:ring-mint-300 has-disabled:cursor-default">
                  <input type="checkbox" disabled={m.value === "cash"} checked={m.value === "cash" || s.methods.includes(m.value)} onChange={(e) => set({ methods: e.target.checked ? [...s.methods, m.value] : s.methods.filter((x) => x !== m.value) })} className="size-4 accent-forest-900" />
                  {m.label}
                </label>
              ))}
            </div>
            <p className="mt-2 text-sm text-muted">Without internet on the counter, UPI and card payments can still arrive on a phone or card machine. The cashier must confirm that they did; SoleSync cannot check.</p>
          </fieldset>
        </>
      )}
      {result && <Notice result={{ ok: result.ok, message: result.message }} />}
      <SubmitButton pending={pending} className="justify-self-start">
        Save
      </SubmitButton>
    </form>
  );
}
