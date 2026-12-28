"use client";

import { AlertTriangle, ChevronDown, Minus, PauseCircle, Plus, ReceiptText, ShoppingBag, Trash2, UserRound, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { completeSaleAction, createCustomerAction, holdBillAction, type SaleResult } from "@/app/actions/sales";
import { Dialog, Thumb, newRequestKey } from "@/components/inventory/kit";
import { ScanBar } from "@/components/scanner/ScanBar";
import { Notice, inputClass, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { KeptBills, OfflineNotice, SavedHere } from "@/components/offline/counter-parts";
import { useLive } from "@/components/offline/hooks";
import { useBilling, type Billing } from "@/components/offline/useBilling";
import { connectionFailed } from "@/lib/offline/client/connection";
import { counterDb, scopeKey, type LocalSale, type Scope } from "@/lib/offline/client/db";
import { ReceiptActions, type ReceiptDefaults } from "@/components/receipts/ReceiptActions";
import { cn } from "@/lib/cn";
import { formatPaise, paiseToInput, rupeesToPaise } from "@/lib/inventory/constants";
import { payLabel, supplyTypeOf } from "@/lib/sales/constants";
import { NO_DISCOUNT, effectiveDiscountBp, priceSale, type Discount, type SaleTotals } from "@/lib/sales/pricing";
import type { Catalogue as CatalogueData, CounterProduct, CounterSetup, CounterVariant } from "@/lib/sales/queries";
import type { ScanItem } from "@/lib/scanning/contract";
import { INDIAN_STATES } from "@/lib/shop/constants";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { Catalogue, type CatalogueFilters } from "./Catalogue";
import { CustomerPicker } from "./CustomerPicker";
import { PaymentFields, newPayment, readPayment } from "./PaymentFields";
import { EMPTY_CART, cartInput, discountText, itemsOf, pairs, parseDiscount, signature, type CartLine, type CounterCart, type Item, type Items } from "./cart";

/**
 * The billing counter: products on one side, the bill on the other (behind a
 * bar at the bottom of a phone). F2 searches, F8 holds, F9 takes payment.
 */
export function Counter({
  slug,
  branch,
  storageKey,
  setup: given,
  filters,
  initial,
  held,
  heldCount,
  receipt,
  scope = null,
  only = false,
  find,
}: {
  slug: string;
  branch: { id: string; name: string };
  storageKey: string;
  setup: CounterSetup;
  filters: CatalogueFilters;
  initial: CatalogueData | null;
  held: { cart: CounterCart; label: string; version: string } | null;
  heldCount: number;
  receipt: ReceiptDefaults;
  /** This person's offline counter at this branch, when they may bill without internet. */
  scope?: Scope | null;
  /** In the offline app: products and bills are always this device's, and nothing links to pages that need internet. */
  only?: boolean;
  /** What to search for first. */
  find?: string;
}) {
  const router = useRouter();
  const billing = useBilling({ slug, branchId: branch.id, scope, storageKey, only });
  const { offline } = billing;
  const { items: loadItems, readDraft, writeDraft } = billing;
  // Offline, the rules are the ones the server signed for this counter.
  const stamp = useLive(async () => (scope ? (await counterDb(scope).read("rules"))?.stamp : undefined), scope ? scopeKey(scope) : "");
  const setup: CounterSetup = useMemo(() => (offline && stamp ? { taxMode: stamp.taxMode, roundOff: stamp.roundOff, chargesGst: stamp.chargesGst, state: stamp.state, discountLimitBp: stamp.discountLimitBp, canChangePrice: stamp.canChangePrice } : given), [offline, stamp, given]);
  const [cart, setCart] = useState<CounterCart>(EMPTY_CART);
  const [items, setItems] = useState<Items>(() => itemsOf(initial?.products ?? []));
  const [ready, setReady] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const [panel, setPanel] = useState<"customer" | "pay" | "hold" | "clear" | "kept" | null>(null);
  const [conflict, setConflict] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [message, setMessage] = useState<SaleResult | null>(null);
  const [said, setSaid] = useState("");
  const [requestKey, setRequestKey] = useState(newRequestKey);
  const search = useRef<HTMLInputElement>(null);
  /** What is on screen: "" before anything, then the version of the held bill opened, or "own". */
  const opened = useRef("");

  /** Looks up today's price and stock of the cart's items. */
  const refreshItems = useCallback(
    async (lines: CartLine[]) => {
      if (!lines.length) return;
      const ids = lines.map((l) => l.variantId);
      const fresh = itemsOf(await loadItems(ids));
      setItems((old) => ({ ...Object.fromEntries(Object.entries(old).filter(([id]) => !ids.includes(id))), ...fresh }));
    },
    [loadItems],
  );

  const open = useCallback(
    async (next: CounterCart, first = false) => {
      try {
        await refreshItems(next.lines);
        setLoadFailed(false);
      } catch {
        setLoadFailed(true);
      }
      // Sizes tapped or scanned while the saved bill was still being read belong on it too.
      setCart((c) => {
        if (!first || !c.lines.length) return next;
        const early = new Map(c.lines.map((l) => [l.variantId, l.quantity]));
        const lines = next.lines.map((l) => ({ ...l, quantity: l.quantity + (early.get(l.variantId) ?? 0) }));
        return { ...next, lines: [...lines, ...c.lines.filter((l) => !next.lines.some((n) => n.variantId === l.variantId))] };
      });
      setReady(true);
    },
    [refreshItems],
  );

  // Pick up the unfinished bill of this person at this branch, or the held bill that was opened.
  useEffect(() => {
    let current = true;
    const start = async () => {
      const draft = await readDraft().catch(() => null);
      if (!current) return;
      const saved = draft?.cart;
      if (draft && !opened.current) setRequestKey(draft.requestKey);
      const next = held?.version ?? "own";
      if (opened.current && (!held || opened.current === next)) {
        // Shown again, or the page was refreshed: the bill on screen stays, its stock is checked again.
        refreshItems(saved?.lines ?? []).catch(() => {});
        return;
      }
      const first = !opened.current;
      opened.current = next;
      if (!held) void open(saved ?? EMPTY_CART, first);
      else if (!saved?.lines.length) void open(held.cart, first);
      else if (saved.heldId === held.cart.heldId) void open({ ...saved, approved: held.cart.approved }, first);
      else {
        setConflict(true);
        void open(saved, first);
      }
    };
    void start();
    return () => {
      current = false;
    };
  }, [readDraft, held, open, refreshItems]);

  // The connection went or came back: prices and stock now come from the other side.
  const side = useRef(offline);
  useEffect(() => {
    if (!ready || side.current === offline) return;
    side.current = offline;
    refreshItems(cart.lines).then(() => setLoadFailed(false)).catch(() => {});
    // Loads the product list again.
    setVersion((v) => v + 1);
  }, [offline, ready, cart.lines, refreshItems]);

  useEffect(() => {
    if (ready) void writeDraft(cart, requestKey).catch(() => {});
  }, [cart, ready, requestKey, writeDraft]);

  const taken = useMemo(() => Object.fromEntries(cart.lines.map((l) => [l.variantId, l.quantity])), [cart.lines]);
  const bill = useMemo(() => {
    const known = cart.lines.filter((l) => items[l.variantId]);
    const priced = priceSale({
      lines: known.map((l) => ({ quantity: l.quantity, unitPricePaise: l.unitPricePaise ?? items[l.variantId].variant.pricePaise, discount: l.discount, gstRate: items[l.variantId].product.gstRate })),
      billDiscount: cart.billDiscount,
      taxMode: setup.taxMode,
      supplyType: supplyTypeOf(setup.chargesGst, setup.state, cart.placeOfSupply),
      roundOff: setup.roundOff,
    });
    const discountBp = effectiveDiscountBp(known.map((l, i) => ({ listPaise: items[l.variantId].variant.pricePaise, quantity: l.quantity, netPaise: priced.lines[i].grossPaise - priced.lines[i].discountPaise - priced.lines[i].billDiscountPaise })));
    return { ...priced, amounts: new Map(known.map((l, i) => [l.variantId, priced.lines[i]])), discountBp };
  }, [cart, items, setup]);

  const missing = cart.lines.filter((l) => !items[l.variantId]);
  const short = cart.lines.filter((l) => items[l.variantId] && items[l.variantId].variant.stock < l.quantity);
  const needsApproval = bill.discountBp > setup.discountLimitBp && (offline || cart.approved !== signature(cart));
  const blocked = !ready || loadFailed || cart.lines.length === 0 || missing.length > 0 || short.length > 0;

  const change = (part: Partial<CounterCart>) => {
    setMessage(null);
    setCart((c) => ({ ...c, ...part }));
  };
  const setLine = (variantId: string, part: Partial<CartLine>) => change({ lines: cart.lines.map((l) => (l.variantId === variantId ? { ...l, ...part } : l)) });
  const add = useCallback(
    (product: CounterProduct, variant: CounterVariant) => {
      setItems((old) => ({ ...old, [variant.id]: { product, variant } }));
      setMessage(null);
      setCart((c) => {
        const line = c.lines.find((l) => l.variantId === variant.id);
        if (!line) return variant.stock < 1 ? c : { ...c, lines: [...c.lines, { variantId: variant.id, quantity: 1, unitPricePaise: null, discount: NO_DISCOUNT }] };
        return line.quantity >= variant.stock ? c : { ...c, lines: c.lines.map((l) => (l === line ? { ...l, quantity: l.quantity + 1 } : l)) };
      });
      setSaid(variant.stock < 1 ? `${product.name} size ${variant.size} is out of stock.` : `${product.name}, ${variant.colour}, size ${variant.size} added.`);
    },
    [],
  );
  /** A scanned item goes on the bill as if its size had been tapped. */
  const addScanned = (i: ScanItem) => {
    const on = cart.lines.find((l) => l.variantId === i.variantId)?.quantity ?? 0;
    const variant: CounterVariant = { id: i.variantId, sku: i.sku, itemCode: i.itemCode, barcode: "", size: i.size, colour: i.colour, colourHex: i.colourHex, pricePaise: i.pricePaise, stock: i.stock, image: i.image };
    add({ id: i.productId, name: i.productName, articleNumber: i.articleNumber, sizeSystem: i.sizeSystem, mrpPaise: i.mrpPaise, gstRate: i.gstRate, image: i.image, variants: [variant] }, variant);
    if (i.stock < 1) return { tone: "bad" as const, text: `Out of stock at ${branch.name}. Not added.` };
    if (on >= i.stock) return { tone: "bad" as const, text: `Only ${i.stock} in stock, and ${on === 1 ? "it is" : "all are"} on this bill.` };
    return { tone: "good" as const, text: on ? `Added. ${pairs(on + 1)} on this bill.` : "Added to the bill." };
  };
  const reset = () => {
    setCart(EMPTY_CART);
    setRequestKey(newRequestKey());
    setMessage(null);
    setSheet(false);
    setVersion((v) => v + 1);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!["F2", "F8", "F9"].includes(e.key) || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      if (e.key === "F2") search.current?.focus();
      if (e.key === "F8" && cart.lines.length) setPanel("hold");
      if (e.key === "F9" && !blocked && !needsApproval) setPanel("pay");
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [cart.lines.length, blocked, needsApproval]);

  /** The server found something different from the screen: show today's prices and stock. */
  const onRefused = (r: SaleResult) => {
    setMessage(r);
    if (r.code === "changed") {
      refreshItems(cart.lines).catch(() => setLoadFailed(true));
      setVersion((v) => v + 1);
    }
  };

  const billPanel = (
    <section aria-label="Bill" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-2 px-5 pt-4 pb-3">
        <h2 className="text-lg font-bold text-ink">
          Bill {cart.lines.length > 0 && <span className="font-medium text-muted">{pairs(bill.totals.quantity)}</span>}
        </h2>
        <div className="flex gap-1">
          {cart.lines.length > 0 && (
            <button type="button" onClick={() => setPanel("clear")} className="inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-muted hover:bg-critical-soft hover:text-critical">
              <Trash2 className="size-4" aria-hidden="true" />
              Clear
            </button>
          )}
          <button type="button" onClick={() => setSheet(false)} aria-label="Back to products" className="inline-flex size-10 items-center justify-center rounded-full text-muted hover:bg-mint-50 lg:hidden">
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <button type="button" onClick={() => setPanel("customer")} className="mx-5 flex min-h-12 items-center gap-3 rounded-xl px-3 text-start text-sm ring-1 ring-line hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500">
        <UserRound className="size-4 shrink-0 text-forest-800" aria-hidden="true" />
        {cart.customer ? (
          <span className="min-w-0 flex-1 py-1.5">
            <span className="block truncate font-semibold text-ink">{cart.customer.name}</span>
            <span className="block text-xs text-muted tabular-nums">{cart.customer.mobile}</span>
          </span>
        ) : (
          <span className="flex-1 text-ink-soft">Walk-in customer</span>
        )}
        <span className="font-semibold text-forest-800">{cart.customer ? "Change" : "Add"}</span>
      </button>
      {cart.customer && (
        <button type="button" onClick={() => change({ customer: null })} className="mx-5 mt-1.5 mb-1 min-h-6 self-start text-xs font-semibold text-muted underline-offset-2 hover:underline">
          Bill as walk-in instead
        </button>
      )}

      <div className="relative min-h-0 flex-1 overflow-y-auto px-5 py-3">
        {loadFailed && (
          <div role="alert" className="mb-3 rounded-2xl bg-critical-soft p-3 text-sm text-critical">
            Prices and stock for this bill could not be loaded. The bill is kept.{" "}
            <button type="button" className="font-semibold underline" onClick={() => open(cart)}>
              Try again
            </button>
          </div>
        )}
        {!ready ? (
          <div className="space-y-3" aria-busy="true" aria-label="Loading the bill">
            <div className="h-14 animate-pulse rounded-xl bg-mint-50" />
            <div className="h-14 animate-pulse rounded-xl bg-mint-50" />
          </div>
        ) : cart.lines.length === 0 ? (
          <div className="flex h-full min-h-44 flex-col items-center justify-center text-center">
            <ShoppingBag className="size-8 text-forest-700/60" aria-hidden="true" />
            <p className="mt-3 font-semibold text-ink">Tap a size to start the bill</p>
            <p className="mt-1 max-w-60 text-sm text-muted">Scan a box, or type a barcode or SKU and press Enter.</p>
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {cart.lines.map((l) => (
              <Line key={l.variantId} line={l} item={items[l.variantId]} payable={bill.amounts.get(l.variantId)} canChangePrice={setup.canChangePrice} onChange={(part) => setLine(l.variantId, part)} onRemove={() => change({ lines: cart.lines.filter((x) => x.variantId !== l.variantId) })} />
            ))}
            <li className="py-1">
              <BillOptions cart={cart} setup={setup} onChange={change} />
            </li>
          </ul>
        )}
      </div>

      {cart.lines.length > 0 && (
        <div className="border-t border-line px-5 pt-3 pb-5">
          <Totals totals={bill.totals} inclusive={setup.taxMode === "inclusive"} />
          {needsApproval && (
            <p className="mt-3 flex items-start gap-2 rounded-xl bg-warning-soft px-3 py-2 text-sm text-ink">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
              {setup.discountLimitBp ? `This is more than the ${setup.discountLimitBp / 100}% discount you can give.` : "You cannot give a discount yourself."} {offline ? "Asking for approval needs the internet." : "Hold the bill to ask for approval."}
            </p>
          )}
          {message && !message.ok && <Notice result={message} className="mt-3" />}
          <div className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-2">
            <button type="button" onClick={() => setPanel("hold")} disabled={!ready || loadFailed || missing.length > 0} className={cn(secondarySmall, "h-14 px-5 text-base")}>
              <PauseCircle className="size-5" aria-hidden="true" />
              Hold
            </button>
            <button type="button" onClick={() => setPanel("pay")} disabled={blocked || needsApproval} className={cn(primarySmall, "h-14 justify-between px-6 text-base")}>
              <span>Take payment</span>
              <span className="tabular-nums">{formatPaise(bill.totals.totalPaise)}</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );

  return (
    <>
      <span role="status" className="sr-only">
        {said}
      </span>
      <OfflineNotice billing={billing} only={only} onKept={() => setPanel("kept")} />
      <div className="mt-5 grid grid-cols-1 items-start gap-5 pb-24 lg:grid-cols-[minmax(0,1fr)_23rem] lg:pb-0">
        <div className="min-w-0">
          <ScanBar slug={slug} branchId={branch.id} workflow="billing" manual={false} enabled={ready && !panel && !conflict} hint="Scan a box to add it to the bill." onItem={addScanned} find={billing.scan} className="mb-4" />
          <Catalogue slug={slug} branchId={branch.id} filters={filters} initial={initial} taken={taken} onPick={add} version={version} inputRef={search} load={billing.catalogue} find={find} />
        </div>
        <div className="card sticky top-24 hidden h-[calc(100dvh-13rem)] min-h-112 flex-col overflow-hidden lg:flex">{billPanel}</div>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur lg:hidden">
        <button type="button" onClick={() => setSheet(true)} className={cn(primarySmall, "h-14 w-full justify-between px-6 text-base")}>
          <span className="flex items-center gap-2">
            <ReceiptText className="size-5" aria-hidden="true" />
            {cart.lines.length ? `View bill, ${pairs(bill.totals.quantity)}` : "Bill is empty"}
          </span>
          <span className="tabular-nums">{formatPaise(bill.totals.totalPaise)}</span>
        </button>
      </div>
      {sheet && (
        <div role="dialog" aria-modal="true" aria-label="Bill" className="fixed inset-0 z-50 flex flex-col bg-white lg:hidden">
          {billPanel}
        </div>
      )}

      <CustomerPicker
        slug={slug}
        find={billing.customers}
        local={offline}
        open={panel === "customer"}
        onClose={() => setPanel(null)}
        onPick={(customer) => {
          change({ customer });
          setPanel(null);
        }}
      />
      <Dialog
        open={panel === "clear"}
        onClose={() => setPanel(null)}
        title="Clear this bill?"
        size="sm"
        footer={
          <>
            <button type="button" className={secondarySmall} onClick={() => setPanel(null)}>
              Keep it
            </button>
            <button
              type="button"
              className={cn(primarySmall, "bg-critical hover:bg-critical/90")}
              onClick={() => {
                reset();
                setPanel(null);
                if (held) router.push(`/w/${slug}/billing`);
              }}
            >
              Clear bill
            </button>
          </>
        }
      >
        <p className="text-sm text-ink-soft">
          {pairs(bill.totals.quantity)} will be taken off.{cart.heldId ? " The held bill stays in the held list." : ""} No stock or money has moved.
        </p>
      </Dialog>
      <Dialog
        open={conflict}
        onClose={() => setConflict(false)}
        title="You have an unfinished bill"
        size="sm"
        footer={
          <>
            <button type="button" className={secondarySmall} onClick={() => setConflict(false)}>
              Keep the unfinished bill
            </button>
            <button
              type="button"
              className={primarySmall}
              onClick={() => {
                setConflict(false);
                if (held) void open(held.cart);
              }}
            >
              Open the held bill
            </button>
          </>
        }
      >
        <p className="text-sm text-ink-soft">Opening the held bill replaces the {pairs(cart.lines.reduce((s, l) => s + l.quantity, 0))} on screen. To keep both, stay here and hold this bill first.</p>
      </Dialog>
      <HoldDialog
        key={`hold-${panel === "hold"}`}
        slug={slug}
        billing={billing}
        totalPaise={bill.totals.totalPaise}
        open={panel === "hold"}
        onClose={() => setPanel(null)}
        cart={cart}
        branchId={branch.id}
        label={held && cart.heldId === held.cart.heldId ? held.label : ""}
        needsApproval={needsApproval}
        onHeld={() => {
          reset();
          setPanel(null);
          if (held) router.push(`/w/${slug}/billing`);
        }}
      />
      {panel === "kept" && (
        <KeptBills
          billing={billing}
          busy={cart.lines.length > 0}
          onClose={() => setPanel(null)}
          onOpen={(next) => {
            setPanel(null);
            void open(next);
          }}
        />
      )}
      <PayDialog
        slug={slug}
        billing={billing}
        only={only}
        open={panel === "pay"}
        cart={cart}
        branchId={branch.id}
        totals={bill.totals}
        requestKey={requestKey}
        onClose={() => setPanel(null)}
        onRefused={(r) => {
          setPanel(null);
          onRefused(r);
        }}
        receipt={receipt}
        onSold={reset}
        onNew={() => {
          setPanel(null);
          search.current?.focus();
        }}
      />
      {!offline && heldCount > 0 && cart.lines.length === 0 && ready && (
        <p className="mt-4 hidden text-end text-sm text-muted lg:block">
          <Link href={`/w/${slug}/billing/held`} className="font-semibold text-forest-800 hover:underline">
            {heldCount} held {heldCount === 1 ? "bill" : "bills"}
          </Link>{" "}
          waiting
        </p>
      )}
    </>
  );
}

function Line({ line, item, payable, canChangePrice, onChange, onRemove }: { line: CartLine; item: Item | undefined; payable: { grossPaise: number; discountPaise: number } | undefined; canChangePrice: boolean; onChange: (part: Partial<CartLine>) => void; onRemove: () => void }) {
  const [editing, setEditing] = useState(false);
  const step = "inline-flex size-11 items-center justify-center text-forest-900 hover:bg-mint-50 disabled:opacity-30 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-mint-500";
  if (!item) {
    return (
      <li className="flex items-center justify-between gap-3 py-3 text-sm">
        <p className="text-critical">This product is no longer for sale. Remove it to continue.</p>
        <button type="button" onClick={onRemove} className={secondarySmall}>
          Remove
        </button>
      </li>
    );
  }
  const { product: p, variant: v } = item;
  const name = `${p.name}, ${v.colour}, size ${v.size}`;
  const over = line.quantity > v.stock;
  const price = line.unitPricePaise ?? v.pricePaise;
  const changed = line.discount.value > 0 || price !== v.pricePaise;
  return (
    <li className="py-3">
      <div className="flex gap-3">
        <Thumb url={v.image ?? p.image} alt="" size={44} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm leading-snug font-semibold text-ink">{p.name}</p>
            <button type="button" onClick={onRemove} aria-label={`Remove ${name}`} className="-me-2 -mt-1.5 inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-critical-soft hover:text-critical">
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
          <p className="text-xs text-muted">
            {v.colour}, size <span className="font-bold text-ink">{v.size}</span>, {p.articleNumber}
          </p>
        </div>
      </div>
      <div className="mt-2 flex items-center justify-between gap-3">
        <div className="flex items-center overflow-hidden rounded-xl ring-1 ring-line" role="group" aria-label={`Pairs of ${name}`}>
          <button type="button" className={step} disabled={line.quantity <= 1} onClick={() => onChange({ quantity: line.quantity - 1 })} aria-label="One less">
            <Minus className="size-4" aria-hidden="true" />
          </button>
          <Quantity value={line.quantity} max={v.stock} label={`Quantity of ${name}`} onChange={(quantity) => onChange({ quantity })} />
          <button type="button" className={step} disabled={line.quantity >= v.stock} onClick={() => onChange({ quantity: line.quantity + 1 })} aria-label="One more">
            <Plus className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div className="text-end">
          <p className="font-bold text-ink tabular-nums">{formatPaise((payable?.grossPaise ?? 0) - (payable?.discountPaise ?? 0))}</p>
          <button type="button" onClick={() => setEditing((e) => !e)} aria-expanded={editing} aria-label={`${canChangePrice ? "Price or discount" : "Discount"} on ${name}`} className="inline-flex min-h-6 items-center gap-0.5 text-xs font-semibold text-forest-800 hover:underline">
            {changed ? `${formatPaise(price)} each${line.discount.value ? `, less ${line.discount.kind === "percent" ? `${line.discount.value / 100}%` : formatPaise(line.discount.value)}` : ""}` : line.quantity > 1 ? `${formatPaise(price)} each` : "Discount"}
            <ChevronDown className={cn("size-3 transition-transform", editing && "rotate-180")} aria-hidden="true" />
          </button>
        </div>
      </div>
      {over && (
        <p role="alert" className="mt-2 text-sm font-semibold text-critical">
          {v.stock > 0 ? `Only ${v.stock} left. ` : "Out of stock. "}
          {v.stock > 0 && (
            <button type="button" className="underline" onClick={() => onChange({ quantity: v.stock })}>
              Change to {v.stock}
            </button>
          )}
        </p>
      )}
      {editing && (
        <div className="mt-2 grid grid-cols-1 gap-3 rounded-2xl bg-mint-50/70 p-3">
          <DiscountInput label="Discount on this line" value={line.discount} onChange={(discount) => onChange({ discount })} />
          {canChangePrice && <PriceInput price={price} list={v.pricePaise} mrp={p.mrpPaise} onChange={(unitPricePaise) => onChange({ unitPricePaise })} />}
        </div>
      )}
    </li>
  );
}

/** Lets the field be emptied while typing; the bill keeps the last valid number. */
function Quantity({ value, max, label, onChange }: { value: number; max: number; label: string; onChange: (n: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      inputMode="numeric"
      aria-label={label}
      value={text ?? String(value)}
      onChange={(e) => {
        const t = e.target.value.replace(/\D/g, "").slice(0, 3);
        const n = Math.min(Number(t), Math.max(1, max));
        setText(t && String(n));
        if (n >= 1) onChange(n);
      }}
      onBlur={() => setText(null)}
      className="h-11 w-11 bg-transparent text-center font-bold text-ink tabular-nums focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-mint-500"
    />
  );
}

function DiscountInput({ label, value, onChange }: { label: string; value: Discount; onChange: (d: Discount) => void }) {
  const [text, setText] = useState(() => discountText(value));
  const [bad, setBad] = useState(false);
  const update = (kind: Discount["kind"], t: string) => {
    setText(t);
    const d = parseDiscount(kind, t);
    setBad(d === null);
    if (d) onChange(d);
  };
  return (
    <div>
      <span className="text-sm font-semibold text-ink">{label}</span>
      <div className="mt-1 flex gap-2">
        <input inputMode="decimal" aria-label={label} aria-invalid={bad || undefined} value={text} placeholder="0" onChange={(e) => update(value.kind, e.target.value)} className={cn(inputClass, "min-w-0 flex-1 tabular-nums")} />
        <div className="flex shrink-0 rounded-xl bg-white p-1 ring-1 ring-line" role="group" aria-label={`${label}: percent or rupees`}>
          {(["percent", "amount"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={value.kind === k} aria-label={k === "percent" ? "Percent" : "Rupees"} onClick={() => update(k, k === value.kind ? text : "")} className={cn("h-9 w-10 rounded-lg text-sm font-bold", value.kind === k ? "bg-forest-900 text-white" : "text-ink-soft hover:bg-mint-50")}>
              {k === "percent" ? "%" : "₹"}
            </button>
          ))}
        </div>
      </div>
      {bad && <p className="mt-1 text-xs font-semibold text-critical">{value.kind === "percent" ? "Enter 0 to 100." : "Enter an amount in rupees."}</p>}
    </div>
  );
}

function PriceInput({ price, list, mrp, onChange }: { price: number; list: number; mrp: number; onChange: (p: number | null) => void }) {
  const [text, setText] = useState(paiseToInput(price));
  const parsed = rupeesToPaise(text);
  const bad = parsed === null || (mrp > 0 && parsed > mrp);
  return (
    <label className="text-sm font-semibold text-ink">
      Price per pair ₹
      <input
        inputMode="decimal"
        aria-invalid={bad || undefined}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const p = rupeesToPaise(e.target.value);
          if (p !== null && !(mrp > 0 && p > mrp)) onChange(p === list ? null : p);
        }}
        className={cn(inputClass, "mt-1 tabular-nums")}
      />
      {bad && <span className="mt-1 block text-xs text-critical">{parsed === null ? "Enter an amount in rupees." : `Not above the MRP of ${formatPaise(mrp)}.`}</span>}
    </label>
  );
}

function BillOptions({ cart, setup, onChange }: { cart: CounterCart; setup: CounterSetup; onChange: (part: Partial<CounterCart>) => void }) {
  const used = [cart.billDiscount.value > 0 && "discount", cart.placeOfSupply && cart.placeOfSupply !== setup.state && `supplied to ${cart.placeOfSupply}`, cart.notes && "note"].filter(Boolean);
  return (
    <details className="group">
      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between text-sm font-semibold text-forest-800 [&::-webkit-details-marker]:hidden">
        <span>
          Bill discount and options
          {used.length > 0 && <span className="block text-xs font-normal text-muted">With {used.join(", ")}</span>}
        </span>
        <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="mt-1 mb-3 grid grid-cols-1 gap-3 rounded-2xl bg-mint-50/70 p-3">
        <DiscountInput label="Discount on the whole bill" value={cart.billDiscount} onChange={(billDiscount) => onChange({ billDiscount })} />
        {setup.chargesGst && (
          <label className="text-sm font-semibold text-ink">
            Goods supplied to
            <select value={cart.placeOfSupply || setup.state} onChange={(e) => onChange({ placeOfSupply: e.target.value === setup.state ? "" : e.target.value })} className={cn(inputClass, "mt-1")}>
              {INDIAN_STATES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-xs font-normal text-muted">Change this only when the goods go to another state. IGST then applies.</span>
          </label>
        )}
        <label className="text-sm font-semibold text-ink">
          Note
          <input maxLength={300} value={cart.notes} onChange={(e) => onChange({ notes: e.target.value })} className={cn(inputClass, "mt-1")} />
        </label>
      </div>
    </details>
  );
}

function Totals({ totals: t, inclusive }: { totals: SaleTotals; inclusive: boolean }) {
  const gst = t.cgstPaise + t.sgstPaise + t.igstPaise;
  const discount = t.discountPaise + t.billDiscountPaise;
  const row = (label: string, value: string) => (
    <div className="flex justify-between gap-3 py-0.5">
      <dt className="text-muted">{label}</dt>
      <dd className="text-ink-soft tabular-nums">{value}</dd>
    </div>
  );
  return (
    <dl className="text-sm">
      {(discount > 0 || !inclusive) && row("Goods", formatPaise(t.grossPaise))}
      {discount > 0 && row("Discount", `− ${formatPaise(discount)}`)}
      {gst > 0 && row(`${t.igstPaise ? "IGST" : "CGST + SGST"}${inclusive ? " included" : ""}`, formatPaise(gst))}
      {t.roundOffPaise !== 0 && row("Round off", `${t.roundOffPaise > 0 ? "+" : "−"} ${formatPaise(Math.abs(t.roundOffPaise))}`)}
      <div className="mt-1 flex items-baseline justify-between gap-3">
        <dt className="font-bold text-ink">To pay</dt>
        <dd className="text-2xl font-bold text-ink tabular-nums">{formatPaise(t.totalPaise)}</dd>
      </div>
    </dl>
  );
}

function HoldDialog({ slug, billing, totalPaise, open, onClose, cart, branchId, label: initialLabel, needsApproval, onHeld }: { slug: string; billing: Billing; totalPaise: number; open: boolean; onClose: () => void; cart: CounterCart; branchId: string; label: string; needsApproval: boolean; onHeld: () => void }) {
  const [label, setLabel] = useState(initialLabel);
  const [key] = useState(newRequestKey);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<SaleResult | null>(null);
  const hold = async () => {
    setPending(true);
    try {
      if (billing.offline) {
        await billing.hold(cart, label.trim(), totalPaise);
        return onHeld();
      }
      const ready = await withCustomer(slug, cart);
      if (!ready.ok) return setResult(ready);
      const r = await holdBillAction(slug, { requestKey: key, id: cart.heldId, branchId, label, cart: cartInput(ready.cart), requestApproval: needsApproval });
      if (r.ok) onHeld();
      else setResult(r);
    } catch {
      setResult({ ok: false, message: billing.offline ? "The bill could not be held on this device. It is still on screen; try again." : "We couldn't reach the server. The bill is still on screen; try again." });
    } finally {
      setPending(false);
    }
  };
  const ask = needsApproval && !billing.offline;
  return (
    <Dialog open={open} onClose={onClose} title={ask ? "Hold and ask for approval" : billing.offline ? "Hold on this device" : "Hold this bill"} size="sm">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void hold();
        }}
        className="grid grid-cols-1 gap-4"
      >
        <p className="text-sm text-ink-soft">{billing.offline ? "The bill waits on this device only, under Held on this device. It does not keep the stock aside." : ask ? "A manager or the owner will see the discount in Held bills. Once approved, open the bill from there and take payment." : "The bill waits in Held bills. It does not keep the stock aside."}</p>
        <label className="text-sm font-semibold text-ink">
          Name to find it by (optional)
          <input data-autofocus="" value={label} maxLength={40} placeholder="Blue shirt, trying size 9" onChange={(e) => setLabel(e.target.value)} className={cn(inputClass, "mt-1.5")} />
        </label>
        {result && !result.ok && <Notice result={result} />}
        <button type="submit" disabled={pending} className={cn(primarySmall, "h-12 text-base")}>
          {pending && <LatticeLoader className="size-4" />}
          {ask ? "Send for approval" : "Hold bill"}
        </button>
      </form>
    </Dialog>
  );
}

type Sold = { id: string; number: string; totalPaise: number; changePaise: number; pairs: number; paidBy: string; local?: LocalSale };

/** A customer typed in while offline exists only on the bill; the server needs them on record first. */
async function withCustomer(slug: string, cart: CounterCart): Promise<{ ok: true; cart: CounterCart } | SaleResult & { ok: false }> {
  if (!cart.customer || cart.customer.id) return { ok: true, cart };
  const r = await createCustomerAction(slug, { name: cart.customer.name, mobile: cart.customer.mobile }, { quiet: true });
  // Already a customer: the answer carries their record.
  return r.id ? { ok: true, cart: { ...cart, customer: { ...cart.customer, id: r.id } } } : { ok: false, message: r.message ?? "The customer could not be saved. Try again." };
}
/** With a prepared counter there is somewhere else to save the bill, so nobody waits long for a server that does not answer. */
const inTime = <T,>(work: Promise<T>, ms: number): Promise<T> => Promise.race([work, new Promise<never>((_, no) => setTimeout(() => no(new Error("timeout")), ms))]);

function PayDialog({ slug, billing, only, open, cart, branchId, totals, requestKey, receipt, onClose, onRefused, onSold, onNew }: { billing: Billing; only: boolean; receipt: ReceiptDefaults; slug: string; open: boolean; cart: CounterCart; branchId: string; totals: SaleTotals; requestKey: string; onClose: () => void; onRefused: (r: SaleResult) => void; onSold: () => void; onNew: () => void }) {
  const [draft, setDraft] = useState(newPayment);
  const [sold, setSold] = useState<Sold | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<SaleResult | null>(null);
  const [tried, setTried] = useState(false);
  /** The server was asked and did not answer: the bill may or may not be saved there. */
  const [doubt, setDoubt] = useState(false);
  const methods = useLive(async () => (await billing.db?.read("rules"))?.grant.methods, billing.db?.name ?? "");
  const due = totals.totalPaise;
  const read = readPayment(draft, due);
  const problem = due === 0 ? "" : read.problem;

  const close = () => {
    if (pending) return;
    setTried(false);
    setResult(null);
    setDoubt(false);
    setDraft(newPayment());
    if (sold) {
      setSold(null);
      onNew();
    } else onClose();
  };
  const paidBy = due === 0 ? "" : [...new Set(read.payload.map((p) => payLabel(p.method)))].join(" + ");
  const payLocal = async () => {
    const r = await billing.sell({ requestKey, cart, payments: due === 0 ? [] : read.payload, confirmed: draft.confirmed, expectedTotalPaise: due });
    if (r.ok) {
      setSold({ id: r.sale.operationId, number: r.sale.reference, totalPaise: due, changePaise: read.change, pairs: totals.quantity, paidBy, local: r.sale });
      setDraft(newPayment());
      onSold();
    } else if (r.code) {
      setDraft(newPayment());
      onRefused({ ok: false, code: r.code, message: r.message });
    } else setResult(r);
  };
  const pay = async (here = billing.offline) => {
    setTried(true);
    if (problem || pending) return;
    setPending(true);
    setResult(null);
    try {
      if (here) {
        await payLocal();
        setPending(false);
        setTried(false);
        return;
      }
      await billing.startTry(requestKey, cart);
      const work = withCustomer(slug, cart).then((ready): Promise<SaleResult> | SaleResult => (ready.ok ? completeSaleAction(slug, { requestKey, branchId, heldBillId: cart.heldId, cart: cartInput(ready.cart), payments: due === 0 ? [] : read.payload, confirmed: draft.confirmed, expectedTotalPaise: due }) : ready));
      const r = await (billing.ready ? inTime(work, 20_000) : work);
      // "Something went wrong" leaves the sale in doubt; a named refusal does not.
      if (r.ok || r.code) await billing.endTry(requestKey, r.ok).catch(() => {});
      if (r.ok) {
        setSold({ id: r.id!, number: r.number!, totalPaise: due, changePaise: read.change, pairs: totals.quantity, paidBy });
        setDraft(newPayment());
        onSold();
      } else if (r.code) {
        setDraft(newPayment());
        onRefused(r);
      } else setResult(r);
    } catch {
      if (billing.ready) {
        connectionFailed();
        setDoubt(true);
        setResult({ ok: false, message: "SoleSync did not answer. Save the bill on this device and carry on: if it did get through, it will not be billed twice." });
      } else setResult({ ok: false, message: here ? "The bill could not be saved on this device. Try again; it will not be saved twice." : "We couldn't reach the server, so we don't know yet whether the bill was saved. Press Complete sale again: it will not be billed twice." });
    }
    setPending(false);
    setTried(false);
  };

  if (sold) {
    return (
      <Dialog open={open} onClose={close} title={sold.local ? "Sale saved on this device" : "Sale complete"} size="sm">
        <div className="grid grid-cols-1 gap-5">
          <div className="rounded-2xl bg-forest-900 p-5 text-white" role="status">
            <p className="text-sm text-white/75">{sold.changePaise > 0 ? "Give change" : "Paid"}</p>
            <p className="mt-1 text-4xl font-bold tabular-nums">{formatPaise(sold.changePaise || sold.totalPaise)}</p>
            <p className="mt-3 text-sm text-white/75">
              {sold.local ? "Reference" : "Bill"} {sold.number}, {pairs(sold.pairs)}
              {sold.changePaise > 0 ? `, ${formatPaise(sold.totalPaise)}` : ""}
              {sold.paidBy && `, paid by ${sold.paidBy}`}
            </p>
          </div>
          {/* The sale is saved. Nothing below can undo it, and nothing is sent until someone taps it. */}
          {sold.local && billing.db ? <SavedHere db={billing.db} operationId={sold.id} format={receipt.format} language={receipt.language} /> : <ReceiptActions target={{ slug, kind: "sale", id: sold.id }} defaults={receipt} focusFirst={receipt.action !== "none"} />}
          <div className={cn("grid gap-2 border-t border-line pt-5", !sold.local && "grid-cols-2")}>
            {!sold.local && (
              <Link href={`/w/${slug}/sales/${sold.id}`} className={cn(secondarySmall, "h-12 text-base")}>
                View bill
              </Link>
            )}
            <button type="button" autoFocus={Boolean(sold.local) || receipt.action === "none"} onClick={close} className={cn(primarySmall, "h-12 text-base")}>
              New bill
            </button>
          </div>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog open={open} onClose={close} title="Take payment" size="sm">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void pay();
        }}
        className="grid grid-cols-1 gap-5"
      >
        <p className="flex items-baseline justify-between gap-3">
          <span className="text-ink-soft">{pairs(totals.quantity)}, to pay</span>
          <span className="text-3xl font-bold text-ink tabular-nums">{formatPaise(due)}</span>
        </p>
        {due === 0 ? <p className="text-sm text-ink-soft">Nothing is due on this bill.</p> : <PaymentFields duePaise={due} value={draft} onChange={setDraft} methods={billing.offline ? (methods ?? ["cash"]) : undefined} />}
        {tried && problem && (
          <p role="alert" className="text-sm font-semibold text-critical">
            {problem}
          </p>
        )}
        {result && !result.ok && <Notice result={result} />}
        {doubt && !billing.offline && billing.ready && (
          <button type="button" disabled={pending} onClick={() => void pay(true)} className={cn(primarySmall, "h-14 text-base")}>
            Save on this device
          </button>
        )}
        <button type="submit" disabled={pending} className={cn(doubt && !billing.offline ? secondarySmall : primarySmall, "h-14 text-base")}>
          {pending && <LatticeLoader className="size-5" />}
          {pending ? "Saving the bill" : doubt && !billing.offline ? "Ask the server again" : "Complete sale"}
        </button>
        {billing.offline && !only && <p className="text-center text-sm text-muted">Saved on this device, and sent when the internet is back.</p>}
      </form>
    </Dialog>
  );
}
