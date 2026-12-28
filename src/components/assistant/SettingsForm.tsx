"use client";

import { useState, type FormEvent } from "react";
import { saveAiSettingsAction, type AssistantResult } from "@/app/actions/assistant";
import { SubmitButton } from "@/components/purchases/controls";
import { Notice, SelectInput, TextInput } from "@/components/workspace/ui";
import { AI_LANGUAGES, AI_ROLES, RETENTION_DAYS, type AiSettings } from "@/lib/ai/settings";

export function AssistantSettingsForm({ slug, initial, company }: { slug: string; initial: AiSettings; company: string }) {
  const [s, setS] = useState({ ...initial, dailyPerPerson: String(initial.dailyPerPerson), monthlyPerShop: String(initial.monthlyPerShop) });
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<AssistantResult | null>(null);
  const set = (part: Partial<typeof s>) => {
    setResult(null);
    setS((p) => ({ ...p, ...part }));
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setPending(true);
    try {
      setResult(await saveAiSettingsAction(slug, s));
    } catch {
      setResult({ ok: false, message: "We couldn't reach the server. Try again." });
    }
    setPending(false);
  };
  const box = (checked: boolean, onChange: (on: boolean) => void, label: string, hint: string) => (
    <label key={label} className="flex cursor-pointer items-start gap-3 py-2">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-forest-900" />
      <span className="text-sm">
        <span className="font-semibold text-ink">{label}</span>
        <span className="block text-muted">{hint}</span>
      </span>
    </label>
  );
  return (
    <form onSubmit={save} noValidate className="card grid gap-5 p-5 sm:p-6" aria-labelledby="ai-rules">
      <div>
        <h2 id="ai-rules" className="font-bold text-ink">
          Rules
        </h2>
        {box(s.enabled, (enabled) => set({ enabled }), "Use the AI assistant in this shop", `Questions, and the figures needed to answer them, are sent to ${company || "the AI service"}. Names of customers and staff in your records, mobile numbers and email addresses are left out.`)}
      </div>
      {s.enabled && (
        <>
          <fieldset>
            <legend className="text-sm font-semibold text-ink">Who may use it, besides you</legend>
            {AI_ROLES.map((r) => box(s.roles.includes(r.value), (on) => set({ roles: on ? [...s.roles, r.value] : s.roles.filter((x) => x !== r.value) }), r.label, r.hint))}
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectInput label="Language of the answers" value={s.language} onChange={(e) => set({ language: e.target.value as AiSettings["language"] })} options={AI_LANGUAGES} />
            <SelectInput label="Delete conversations after" value={String(s.retentionDays)} onChange={(e) => set({ retentionDays: Number(e.target.value) as AiSettings["retentionDays"] })} options={RETENTION_DAYS.map((n) => ({ value: String(n), label: `${n} days` }))} />
            <TextInput label="Questions a person may ask in a day" inputMode="numeric" value={s.dailyPerPerson} onChange={(e) => set({ dailyPerPerson: e.target.value })} error={result?.fieldErrors?.dailyPerPerson} />
            <TextInput label="Questions the shop may ask in a month" inputMode="numeric" value={s.monthlyPerShop} onChange={(e) => set({ monthlyPerShop: e.target.value })} error={result?.fieldErrors?.monthlyPerShop} />
          </div>
          <fieldset className="border-t border-line pt-4">
            <legend className="sr-only">Voice</legend>
            {box(s.voice, (voice) => set({ voice }), "Let people speak with the assistant", "The browser turns speech into words. Chrome sends the sound to Google for that, Edge to Microsoft and Safari to Apple. SoleSync never receives or keeps the sound. Each spoken question counts like a typed one.")}
            {s.voice && s.roles.length > 0 && (
              <div className="ps-8">
                <p className="pt-1 text-sm font-semibold text-ink">Who may speak with it, besides you</p>
                {AI_ROLES.filter((r) => s.roles.includes(r.value)).map((r) => box(s.voiceRoles.includes(r.value), (on) => set({ voiceRoles: on ? [...s.voiceRoles, r.value] : s.voiceRoles.filter((x) => x !== r.value) }), r.label, "With the same limits as when they type."))}
              </div>
            )}
          </fieldset>
          <p className="text-sm text-muted">Conversations are private to the person who had them. You see how much is asked, not what. A shorter time for keeping them also applies to old conversations.</p>
        </>
      )}
      {result && <Notice result={{ ok: result.ok, message: result.message }} />}
      <SubmitButton pending={pending} className="justify-self-start">
        Save
      </SubmitButton>
    </form>
  );
}
