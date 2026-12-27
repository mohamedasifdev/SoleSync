"use client";

import { useEffect, useMemo, useRef } from "react";
import { fetchCatalogue, readCart, writeCart, EMPTY_CART, type CounterCart } from "@/components/sales/cart";
import { lookUp, type PendingScan } from "@/components/scanner/client";
import { newRequestKey } from "@/components/inventory/kit";
import { localCatalogue, localCustomers, localItems, localScan } from "@/lib/offline/client/catalogue";
import { connectionFailed, isDown } from "@/lib/offline/client/connection";
import { counterDb, type CounterDB, type Scope } from "@/lib/offline/client/db";
import { keepFiles } from "@/lib/offline/client/download";
import { sellOffline, type SellInput } from "@/lib/offline/client/sell";
import { syncNow } from "@/lib/offline/client/sync";
import type { Catalogue, CustomerPick } from "@/lib/sales/queries";
import type { ScanFailure, ScanResult } from "@/lib/scanning/contract";
import { useConnection, useCounterView } from "./hooks";

/**
 * Where the billing counter gets its products from and where its bills go:
 * the server while it can be reached, this device otherwise. A request that
 * fails on a prepared counter is answered from the device at once, so the
 * cashier does not have to wait or try again.
 */
export function useBilling({ slug, branchId, scope, storageKey, only }: { slug: string; branchId: string; scope: Scope | null; storageKey: string; /** In the offline app: always this device. */ only: boolean }) {
  const { network } = useConnection();
  const view = useCounterView(scope);
  const db = useMemo(() => (scope ? counterDb(scope) : null), [scope]);
  const ready = view?.state === "ready";
  const offline = only || (ready && isDown(network));
  const now = useRef({ offline, ready });
  useEffect(() => {
    now.current = { offline, ready };
  });

  // This page's own camera and dialogs, for when the connection goes while it is open.
  useEffect(() => {
    if (ready && !offline && navigator.serviceWorker?.controller) void keepFiles(navigator.serviceWorker.controller);
  }, [ready, offline]);

  const api = useMemo(() => {
    /** The server's answer, or this device's when the server cannot be reached. */
    const either = async <T,>(online: () => Promise<T>, local: (db: CounterDB) => Promise<T>, signal?: AbortSignal): Promise<T> => {
      if (db && now.current.offline) return local(db);
      try {
        return await online();
      } catch (error) {
        const status = Number((error as Error).message);
        if (signal?.aborted || !db || !now.current.ready || (status && status < 500)) throw error;
        connectionFailed();
        return local(db);
      }
    };
    return {
      catalogue: (q: Record<string, string>, signal?: AbortSignal): Promise<Catalogue> => either(() => fetchCatalogue(slug, { branch: branchId, ...q }, signal), (d) => localCatalogue(d, q), signal),
      items: (ids: string[]) => either(async () => (await fetchCatalogue(slug, { branch: branchId, ids: ids.join(",") })).products, (d) => localItems(d, ids)),
      scan: async (scan: PendingScan): Promise<ScanResult | ScanFailure> => {
        const local = (d: CounterDB) => localScan(d, { ...scan, workflow: "billing" }).catch((): ScanFailure => ({ status: "failed", message: "This code could not be looked up on this device. Scan it again." }));
        if (db && now.current.offline) return local(db);
        const r = await lookUp(slug, branchId, "billing", scan);
        if (r.status !== "network" || !db || !now.current.ready) return r;
        connectionFailed();
        return local(db);
      },
      customers: (q: string, signal: AbortSignal): Promise<CustomerPick[]> =>
        either(
          async () => {
            const res = await fetch(`/api/w/${slug}/customers?q=${encodeURIComponent(q)}`, { signal, cache: "no-store" });
            if (!res.ok) throw new Error(String(res.status));
            return (await res.json()).customers;
          },
          (d) => localCustomers(d, q),
          signal,
        ),

      /** The unfinished bill. A prepared counter keeps it in its database, with the key that stops it being billed twice. */
      readDraft: async (): Promise<{ cart: CounterCart; requestKey: string } | null> => {
        if (db && (await db.read("counter").catch(() => undefined))) {
          const d = await db.drafts.get("cart");
          if (d) return { cart: { ...EMPTY_CART, ...d.cart }, requestKey: d.requestKey };
        }
        const cart = readCart(storageKey);
        return cart && { cart, requestKey: newRequestKey() };
      },
      writeDraft: async (cart: CounterCart, requestKey: string) => {
        if (!db || !(await db.read("counter").catch(() => undefined))) return writeCart(storageKey, cart);
        if (cart.lines.length || cart.customer || cart.heldId) await db.drafts.put({ id: "cart", cart, requestKey, at: Date.now() });
        else await db.drafts.delete("cart");
        writeCart(storageKey, EMPTY_CART);
      },

      /** Before asking the server for a sale: its pairs may be this counter's own, so they are not sold offline meanwhile. */
      startTry: async (requestKey: string, cart: CounterCart) => {
        if (db && now.current.ready) await db.online.put({ requestKey, at: Date.now(), doneAt: null, lines: cart.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })) });
      },
      endTry: async (requestKey: string, sold: boolean) => {
        if (!db) return;
        if (sold) await db.online.update(requestKey, { doneAt: Date.now() });
        else await db.online.delete(requestKey);
      },
      sell: async (input: SellInput) => {
        if (!db) throw new Error("not prepared");
        const r = await sellOffline(db, input);
        if (r.ok) void syncNow(db).catch(() => undefined);
        return r;
      },
      hold: async (cart: CounterCart, label: string, totalPaise: number) => {
        if (!db) throw new Error("not prepared");
        const id = newRequestKey();
        await db.transaction("rw", [db.held, db.drafts, db.events], async () => {
          await db.held.put({ id, label, cart, at: Date.now(), totalPaise, pairs: cart.lines.reduce((s, l) => s + l.quantity, 0) });
          await db.drafts.delete("cart");
          await db.note("held", label);
        });
      },
    };
  }, [db, slug, branchId, storageKey]);

  return { ...api, db, offline, ready, network, view };
}
export type Billing = ReturnType<typeof useBilling>;
