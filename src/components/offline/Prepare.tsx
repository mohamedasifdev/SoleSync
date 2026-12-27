"use client";

import { Check, Circle, Clock3 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Dialog } from "@/components/inventory/kit";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { Notice, TextInput, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { pinProblem, setPin } from "@/lib/offline/client/access";
import { counterDb, type Scope } from "@/lib/offline/client/db";
import { prepare, STAGES, type Stage } from "@/lib/offline/client/download";
import { useLive } from "./hooks";

type Step = { stage: Stage; done: number; total: number };

/** Turns this browser into an offline counter: a name, a PIN, then the download. Can be started again at any time. */
export function PrepareDialog({ scope, branchName, open, onClose }: { scope: Scope; branchName: string; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Prepare offline billing" description={`This device, at ${branchName}`} size="sm">
      <Steps scope={scope} onClose={onClose} />
    </Dialog>
  );
}

function Steps({ scope, onClose }: { scope: Scope; onClose: () => void }) {
  const db = counterDb(scope);
  const known = useLive(async () => ({ pin: Boolean(await db.read("pin")), counter: (await db.read("counter")) ?? null }), db.name);
  const [name, setName] = useState<string | null>(null);
  const [pin, setPinText] = useState("");
  const [again, setAgain] = useState("");
  const [errors, setErrors] = useState<{ pin?: string; again?: string }>({});
  const [step, setStep] = useState<Step | null>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string; code?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  if (!known) return <div className="h-40 animate-pulse rounded-xl bg-mint-50" aria-busy="true" />;
  const start = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!known.pin) {
      const found = { pin: pinProblem(pin) ?? undefined, again: pin !== again ? "The two PINs are different." : undefined };
      setErrors(found);
      if (found.pin || found.again) return;
    }
    setBusy(true);
    setResult(null);
    setStep({ stage: "device", done: 0, total: 0 });
    try {
      if (!known.pin) await setPin(db, pin);
      const r = await prepare(db, name?.trim() ?? "", (stage, done = 0, total = 0) => setStep({ stage, done, total }));
      setResult(r.ok ? { ok: true, message: "Offline mode ready." } : r);
      if (!r.ok) setStep((s) => (r.code === "pending" ? null : s));
    } catch (error) {
      console.error("[offline] prepare", error);
      setResult({ ok: false, message: (error as Error).name === "QuotaExceededError" ? "This device does not have enough free space." : "Preparing stopped because of a problem on this device. Try again." });
    }
    setBusy(false);
  };

  if (result?.code === "pending" || (known.counter?.status === "pending" && !step)) {
    return (
      <div className="grid justify-items-center gap-3 py-4 text-center">
        <span className="flex size-12 items-center justify-center rounded-2xl bg-warning-soft text-warning">
          <Clock3 className="size-6" aria-hidden="true" />
        </span>
        <p className="font-bold text-ink">Waiting for the owner</p>
        <p className="text-sm text-muted">The shop owner has to approve this counter under Offline billing, Counters. Then come back here to finish.</p>
        <div className="mt-2 flex gap-2">
          <button type="button" onClick={onClose} className={secondarySmall}>
            Close
          </button>
          <button type="button" disabled={busy} onClick={() => void start()} className={primarySmall}>
            {busy && <LatticeLoader className="size-4" />}
            Check again
          </button>
        </div>
      </div>
    );
  }
  if (step) {
    const at = STAGES.findIndex((s) => s.key === step.stage);
    return (
      <div className="grid gap-4">
        <ol className="grid gap-1">
          {STAGES.map((s, i) => {
            const done = i < at || step.stage === "ready";
            const now = i === at && !done;
            return (
              <li key={s.key} aria-current={now ? "step" : undefined} className={cn("flex min-h-10 items-center gap-3 text-sm", done ? "text-ink" : now ? "font-semibold text-ink" : "text-muted")}>
                {done ? <Check className="size-5 rounded-full bg-mint-500 p-0.5 text-white" aria-hidden="true" /> : now && busy ? <LatticeLoader className="size-5 text-info" /> : <Circle className="size-5 text-line" aria-hidden="true" />}
                <span className="flex-1">{s.label}</span>
                {now && step.total > 0 && (
                  <span className="text-muted tabular-nums">
                    {step.done.toLocaleString("en-IN")} of {step.total.toLocaleString("en-IN")}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
        <p role="status" className="sr-only">
          {STAGES[at].label}
        </p>
        {result && !result.ok && <Notice result={result} />}
        {result?.ok ? (
          <>
            <p className="text-sm text-ink-soft">If the internet drops, keep billing as usual. To reopen SoleSync without internet, use this device&apos;s PIN.</p>
            <button type="button" onClick={onClose} className={cn(primarySmall, "h-12 text-base")}>
              Done
            </button>
          </>
        ) : (
          !busy && (
            <button type="button" onClick={() => void start()} className={cn(primarySmall, "h-12 text-base")}>
              Try again
            </button>
          )
        )}
      </div>
    );
  }
  return (
    <form onSubmit={start} noValidate className="grid gap-4">
      <p className="text-sm text-ink-soft">Downloads products, prices and stock to this device, and sets pairs aside so you can go on selling without internet.</p>
      <TextInput label="Name of this counter" placeholder="Front desk" maxLength={40} value={name ?? known.counter?.name ?? ""} onChange={(e) => setName(e.target.value)} disabled={Boolean(known.counter)} />
      {!known.pin && (
        <>
          <TextInput label="Choose a PIN, 6 to 8 digits" type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={pin} onChange={(e) => setPinText(e.target.value.replace(/\D/g, ""))} error={errors.pin} hint="Only for opening SoleSync on this device without internet. Not your account password." />
          <TextInput label="PIN again" type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={again} onChange={(e) => setAgain(e.target.value.replace(/\D/g, ""))} error={errors.again} />
        </>
      )}
      {result && !result.ok && <Notice result={result} />}
      <button type="submit" disabled={busy} className={cn(primarySmall, "h-12 text-base")}>
        Prepare this device
      </button>
    </form>
  );
}
