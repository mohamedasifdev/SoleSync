"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Popover, primarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { formatPaise } from "@/lib/inventory/constants";
import { checkConnection, isDown } from "@/lib/offline/client/connection";
import { counterDb, counterIndex, scopeKey, type Scope } from "@/lib/offline/client/db";
import { setCurrentPerson } from "@/lib/offline/client/logout";
import { keepSynced, syncNow } from "@/lib/offline/client/sync";
import { ago, clock, useConnection, useCounterView, useNow } from "./hooks";
import { overall, SyncButton, TONES } from "./parts";

export function LiveIndicator({ slug, shopId, userId, branchId }: Scope) {
  const scope = useMemo(() => ({ slug, shopId, userId, branchId }), [slug, shopId, userId, branchId]);
  const { network } = useConnection();
  const view = useCounterView(scope);
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");

  useEffect(() => {
    // Logged in as this person again: this counter may be used once more.
    void setCurrentPerson(scope.userId).catch(() => undefined);
    void counterIndex().counters.update(scopeKey(scope), { loggedOut: false }).catch(() => undefined);
    return keepSynced(scope);
  }, [scope]);

  // One quiet sentence when something that matters has changed.
  const before = useRef({ down: false, waiting: 0 });
  useEffect(() => {
    if (!view) return;
    const down = isDown(network);
    const was = before.current;
    before.current = { down, waiting: view.waiting };
    const text = down && !was.down && view.state === "ready" ? "You are offline. Billing is available." : !down && was.down && view.waiting ? "Internet restored. Synchronizing pending bills." : was.waiting && !view.waiting && !view.attention ? "All transactions synchronized successfully." : "";
    if (!text) return;
    const show = setTimeout(() => setSaid(text), 0);
    const hide = setTimeout(() => setSaid(""), 6000);
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
    };
  }, [network, view]);

  if (!view?.counter && !view?.waiting && !view?.attention) return null;
  const o = overall(network, view, now);
  const spinning = o.tone === "busy";
  return (
    <div>
      <Popover
        align="end"
        label={`Offline billing: ${o.label}`}
        trigger={() => (
          <span className={cn("flex h-9 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold ring-1", TONES[o.tone])} data-testid="offline-status">
            <o.icon className={cn("size-4", spinning && "animate-spin motion-reduce:animate-none")} aria-hidden="true" />
            <span className="hidden xl:inline">{o.label}</span>
            {view.waiting + view.attention > 0 && <span className="tabular-nums xl:hidden">{view.waiting + view.attention}</span>}
          </span>
        )}
      >
        {(close) => (
          <div className="grid gap-3 p-2 text-sm">
            <div>
              <p className="font-bold text-ink">{o.label}</p>
              <p className="text-muted">{o.detail}</p>
            </div>
            <dl className="grid gap-1">
              {[
                ["Waiting on this device", view.waiting ? `${view.waiting}, ${formatPaise(view.waitingPaise)}` : "None"],
                ["Need attention", view.attention ? `${view.attention}, ${formatPaise(view.attentionPaise)}` : "None"],
                ["Last synchronized", ago(view.lastSyncAt, now)],
                ...(view.expiresAt ? [["Offline billing until", clock(view.expiresAt)]] : []),
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4">
                  <dt className="text-muted">{k}</dt>
                  <dd className="text-end font-semibold text-ink tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
            <div className="flex gap-2">
              <SyncButton
                busy={busy}
                onClick={async () => {
                  setBusy(true);
                  if (!isDown((await checkConnection()).network)) await syncNow(counterDb(scope), { force: true });
                  setBusy(false);
                }}
              />
              <Link href={`/w/${slug}/offline`} onClick={close} className={primarySmall}>
                Open sync center
              </Link>
            </div>
          </div>
        )}
      </Popover>
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 top-19 z-70 flex justify-center px-3">
        {said && <p className="rounded-full bg-forest-950 px-4 py-2 text-sm font-semibold text-white shadow-lift">{said}</p>}
      </div>
    </div>
  );
}
