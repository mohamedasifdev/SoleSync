"use client";

import { AlertTriangle, Camera as CameraIcon, CheckCircle2, Keyboard, ScanLine, Settings2, X, XCircle } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Dialog, Swatch, Thumb } from "@/components/inventory/kit";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { TextInput, inputClass, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { formatPaise } from "@/lib/inventory/constants";
import type { ScanFailure, ScanItem, ScanResult, Workflow } from "@/lib/scanning/contract";
import { lookUp, newScan, type PendingScan } from "./client";
import { signal, useScannerSettings, writeSettings } from "./settings";
import { useKeyboardScanner } from "./useKeyboardScanner";

// The camera and its decoder are downloaded only when someone opens the camera.
/** Its files could not be loaded. Scanning with a scanner and typing go on working. */
function CameraMissing() {
  return <p className="mt-3 rounded-xl bg-warning-soft px-3 py-2 text-sm text-ink">The camera could not be loaded. Connect to the internet and open this page again, or use a scanner or the search.</p>;
}
const Camera = dynamic(() => import("./Camera").then((m) => m.Camera).catch(() => CameraMissing), { ssr: false, loading: () => <div className="size-full animate-pulse rounded-2xl bg-forest-950" /> });

/** What the page did with a scanned item, shown under the scanner. */
export type ScanFeedback = { tone: "good" | "warn" | "bad"; text: string };
type Shown = ScanFeedback & { item?: ScanItem | null; retry?: PendingScan; code?: string; status?: ScanResult["status"] | "network" | "denied" | "limited" | "failed" };

/**
 * One scanner for every page: a USB or Bluetooth scanner anywhere on the
 * page, the camera, or a typed code. Each scan is looked up on the server;
 * `onItem` decides what it means here and says what it did.
 */
export function ScanBar({
  slug,
  branchId,
  workflow,
  onItem,
  enabled = true,
  manual = true,
  hint,
  unknownAction,
  className,
  find,
}: {
  slug: string;
  branchId: string;
  workflow: Workflow;
  onItem: (item: ScanItem, event: { eventId: string }) => ScanFeedback | Promise<ScanFeedback>;
  /** Off while a dialog on the page needs the keyboard, such as payment. */
  enabled?: boolean;
  /** Show the box for typing a code. */
  manual?: boolean;
  hint?: string;
  unknownAction?: (code: string) => ReactNode;
  className?: string;
  /** Looks a scan up, when not simply on the server. */
  find?: (scan: PendingScan) => Promise<ScanResult | ScanFailure>;
}) {
  const settings = useScannerSettings();
  const [camera, setCamera] = useState(false);
  const [setup, setSetup] = useState(false);
  const [typed, setTyped] = useState("");
  const [shown, setShown] = useState<Shown | null>(null);
  const [busy, setBusy] = useState(0);
  const [choice, setChoice] = useState<{ result: ScanResult; next: () => void } | null>(null);
  /** Scans are answered in the order they were made, however the network behaves. */
  const queue = useRef<Promise<void>>(Promise.resolve());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // A late answer uses the page as it is then, not as it was when the scan was made.
  const latest = useRef(onItem);
  useLayoutEffect(() => {
    latest.current = onItem;
  });
  const deliver = async (item: ScanItem, scan: { eventId: string }) => {
    // The page takes in this scan before the next one is handled, so each sees the figures the last one left.
    let done: ScanFeedback | Promise<ScanFeedback> | undefined;
    flushSync(() => {
      done = latest.current(item, scan);
    });
    const said = (await done)!;
    setShown({ ...said, item });
    signal(said.tone === "good");
  };
  const handle = (scan: PendingScan) => {
    setBusy((b) => b + 1);
    const answer = find ? find(scan) : lookUp(slug, branchId, workflow, scan);
    queue.current = queue.current.then(async () => {
      try {
        const r = await answer;
        // The person left the page: a late answer must not change anything.
        if (!alive.current) return;
        if ("eventId" in r && r.status === "ok" && r.item) return await deliver(r.item, scan);
        if ("eventId" in r && r.status === "ambiguous") {
          signal(false);
          // Later scans wait until this one is decided.
          await new Promise<void>((next) => setChoice({ result: r, next }));
          return;
        }
        signal(false);
        setShown({ tone: r.status === "unknown" ? "warn" : "bad", text: r.message, status: r.status, code: scan.value, item: "item" in r ? r.item : null, retry: "eventId" in r ? undefined : scan });
      } catch {
        setShown({ tone: "bad", text: "Something went wrong with this scan. Scan it again." });
      } finally {
        setBusy((b) => b - 1);
      }
    });
  };

  useKeyboardScanner((code) => handle(newScan(code, "keyboard")), enabled && !choice && !setup);

  const Icon = shown?.tone === "good" ? CheckCircle2 : shown?.tone === "warn" ? AlertTriangle : XCircle;
  return (
    <section aria-label="Scanner" className={cn("card p-3 sm:p-4", className)}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="me-auto flex min-w-0 items-center gap-2 text-sm text-ink-soft">
          <ScanLine className="size-5 shrink-0 text-forest-700" aria-hidden="true" />
          <span>{hint ?? "Scan with a connected scanner at any time."}</span>
          {busy > 0 && <LatticeLoader className="size-4 text-mint-600" />}
        </p>
        <button type="button" onClick={() => setSetup(true)} aria-label="Scanner settings" className="inline-flex size-10 items-center justify-center rounded-full text-muted hover:bg-mint-50 hover:text-ink focus-visible:outline-2 focus-visible:outline-mint-500">
          <Settings2 className="size-4" aria-hidden="true" />
        </button>
        <button type="button" aria-pressed={camera} onClick={() => setCamera((c) => !c)} className={cn(camera ? secondarySmall : primarySmall, "h-10")}>
          {camera ? <X className="size-4" aria-hidden="true" /> : <CameraIcon className="size-4" aria-hidden="true" />}
          {camera ? "Close camera" : "Scan with camera"}
        </button>
      </div>

      {camera && <Camera onRead={(r) => handle(newScan(r.value, "camera", r.format))} paused={!enabled || Boolean(choice)} className="mt-3 h-64 w-full sm:h-72" />}

      {manual && (
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            // A form inside another form's page must not submit that one.
            e.stopPropagation();
            if (!typed.trim()) return;
            handle(newScan(typed.trim(), "manual"));
            setTyped("");
          }}
        >
          <div className="relative min-w-0 flex-1">
            <Keyboard className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
            <input value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={200} autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-label="Type a barcode or SKU" placeholder="Or type a barcode or SKU" className={cn(inputClass, "h-10 ps-10")} />
          </div>
          <button type="submit" disabled={!typed.trim()} className={cn(secondarySmall, "h-10")}>
            Find
          </button>
        </form>
      )}

      <div aria-live="assertive" aria-atomic="true">
        {shown && (
          <div className={cn("mt-3 flex items-center gap-3 rounded-xl px-3 py-2 text-sm", shown.tone === "good" ? "bg-mint-100 text-forest-800" : shown.tone === "warn" ? "bg-warning-soft text-ink" : "bg-critical-soft text-critical")}>
            {shown.item ? <Thumb url={shown.item.image} alt="" size={40} /> : <Icon className="size-5 shrink-0" aria-hidden="true" />}
            <div className="min-w-0 flex-1">
              <p className="flex items-start gap-1.5 font-semibold">
                {shown.item && <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
                <span className="wrap-anywhere">{shown.text}</span>
              </p>
              {shown.item && (
                <p className="text-ink-soft">
                  {shown.item.productName}, {shown.item.colour}, size {shown.item.size} · {formatPaise(shown.item.pricePaise)} · {shown.item.stock} in stock
                </p>
              )}
            </div>
            {shown.retry && (
              <button
                type="button"
                className={cn(secondarySmall, "shrink-0")}
                onClick={() => {
                  // The same event id: if the first try did get through, it is not a new scan.
                  handle(shown.retry!);
                  setShown(null);
                }}
              >
                Try again
              </button>
            )}
            {shown.status === "unknown" && shown.code && unknownAction?.(shown.code)}
          </div>
        )}
      </div>

      <Chooser
        choice={choice?.result ?? null}
        onClose={(item) => {
          const c = choice!;
          setChoice(null);
          if (item) void deliver(item, c.result).finally(c.next);
          else {
            setShown({ tone: "warn", text: "Nothing was chosen." });
            c.next();
          }
        }}
      />

      <Dialog open={setup} onClose={() => setSetup(false)} title="Scanner settings" description="For this device only." size="sm" footer={<button type="button" className={primarySmall} onClick={() => setSetup(false)}>Done</button>}>
        <div className="grid gap-4 text-sm">
          <fieldset>
            <legend className="font-semibold text-ink">After each code the scanner sends</legend>
            {(
              [
                ["enter-tab", "Enter or Tab", "The usual setting"],
                ["none", "Nothing", "The scan is taken after a short pause"],
              ] as const
            ).map(([value, label, help]) => (
              <label key={value} className="mt-2 flex min-h-10 items-center gap-3">
                <input type="radio" name="scan-end" checked={settings.end === value} onChange={() => writeSettings({ ...settings, end: value })} className="size-4 accent-forest-800" />
                <span>
                  <span className="font-semibold text-ink">{label}</span> <span className="text-muted">{help}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <TextInput label="Prefix to remove" value={settings.prefix} maxLength={10} autoComplete="off" onChange={(e) => writeSettings({ ...settings, prefix: e.target.value })} />
            <TextInput label="Suffix to remove" value={settings.suffix} maxLength={10} autoComplete="off" onChange={(e) => writeSettings({ ...settings, suffix: e.target.value })} />
          </div>
          {(
            [
              ["slow", "Slow wireless scanner"],
              ["sound", "Sound on each scan"],
              ["vibrate", "Vibrate on phones"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex min-h-10 items-center gap-3 font-semibold text-ink">
              <input type="checkbox" checked={settings[key]} onChange={(e) => writeSettings({ ...settings, [key]: e.target.checked })} className="size-4 accent-forest-800" />
              {label}
            </label>
          ))}
          <p className="text-muted">Works with scanners that act as a keyboard, by USB or Bluetooth. If a scan types letters instead of being read, try the slow setting or another terminator.</p>
        </div>
      </Dialog>
    </section>
  );
}

/** One barcode on several sizes: the person says which. Nothing is chosen for them. */
function Chooser({ choice, onClose }: { choice: ScanResult | null; onClose: (item: ScanItem | null) => void }) {
  const colours = [...new Set(choice?.choices.map((c) => `${c.productId}|${c.colour}`) ?? [])];
  return (
    <Dialog open={Boolean(choice)} onClose={() => onClose(null)} title="Which one is it?" description={choice?.message}>
      <div className="grid gap-5">
        {colours.map((key) => {
          const list = choice!.choices.filter((c) => `${c.productId}|${c.colour}` === key);
          const [first] = list;
          return (
            <div key={key}>
              <p className="flex items-center gap-2 text-sm font-semibold text-ink">
                <Thumb url={first.image} alt="" size={36} />
                <span>
                  {first.articleNumber} {first.productName}
                  <span className="flex items-center gap-1.5 font-normal text-ink-soft">
                    <Swatch hex={first.colourHex} />
                    {first.colour}
                  </span>
                </span>
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {list.map((c) => (
                  <button key={c.variantId} type="button" onClick={() => onClose(c)} aria-label={`${c.productName}, ${c.colour}, size ${c.size}, ${c.stock} in stock`} className="flex h-14 min-w-16 flex-col items-center justify-center rounded-xl px-3 ring-1 ring-line hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500">
                    <span className="font-bold text-ink">{c.size}</span>
                    <span className="text-xs text-muted tabular-nums">{c.stock} left</span>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </Dialog>
  );
}
