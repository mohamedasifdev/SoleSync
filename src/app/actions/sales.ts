"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { objectIdString } from "@/lib/inventory/validation";
import { actorName } from "@/lib/purchases/common";
import { authorize, type WorkspaceContext } from "@/lib/rbac/context";
import type { Permission } from "@/lib/rbac/permissions";
import { completeSale } from "@/lib/sales/billing";
import { createCustomer, saveBillingSettings, updateCustomer } from "@/lib/sales/customers";
import { cancelHeld, decideHeld, holdBill } from "@/lib/sales/held";
import { cancelSale, createExchange, createReturn, quoteExchange } from "@/lib/sales/returns";
import { billingSettingsSchema, cancelSaleSchema, completeSaleSchema, customerSchema, decideSchema, exchangeQuoteSchema, exchangeSchema, holdSchema, returnSchema } from "@/lib/sales/validation";

/**
 * Billing, return and customer server actions. Each authorizes from the
 * session and workspace slug, checks its permission, validates the input, then
 * calls the shop-scoped service, which checks branches, limits and records.
 */

export type SaleResult = { ok: boolean; message?: string; id?: string; number?: string; code?: "needs_approval" | "changed"; fieldErrors?: Record<string, string | undefined> };
type Outcome = { ok: true; id: string; message: string; number?: string } | { ok: false; message: string; field?: string; code?: SaleResult["code"]; id?: string };

async function run<S extends z.ZodType>(slug: unknown, permission: Permission, schema: S, input: unknown, op: (ctx: WorkspaceContext, data: z.output<S>, name: string) => Promise<Outcome>, label: string, opts: { quiet?: boolean } = {}): Promise<SaleResult> {
  try {
    await connectDB();
    const auth = await authorize(slug, permission);
    if (!auth.ok) return { ok: false, message: auth.message };
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0] ?? "form")] ??= issue.message;
      return { ok: false, fieldErrors, message: parsed.error.issues[0]?.message ?? "Check the highlighted fields." };
    }
    const r = await op(auth.ctx, parsed.data, await actorName(auth.ctx));
    if (!r.ok) return { ok: false, message: r.message, code: r.code, id: r.id, fieldErrors: r.field ? { [r.field]: r.message } : undefined };
    if (!opts.quiet) refresh();
    return { ok: true, message: r.message, id: r.id, number: r.number };
  } catch (error) {
    console.error(`[sales action] ${label}`, error);
    // The request key makes a retry safe: an operation is never recorded twice.
    return { ok: false, message: "Something went wrong while saving. Try again; nothing will be recorded twice." };
  }
}

const idInput = z.object({ id: objectIdString });

export async function completeSaleAction(slug: string, input: unknown) {
  return run(slug, "billing.operate", completeSaleSchema, input, completeSale, "complete sale");
}
export async function holdBillAction(slug: string, input: unknown) {
  return run(slug, "billing.operate", holdSchema, input, holdBill, "hold bill");
}
export async function cancelHeldAction(slug: string, id: string) {
  return run(slug, "billing.operate", idInput, { id }, (ctx, d) => cancelHeld(ctx, d.id), "cancel held bill");
}
export async function decideHeldAction(slug: string, id: string, approve: boolean) {
  return run(slug, "sales.all", decideSchema, { id, approve }, (ctx, d, name) => decideHeld(ctx, d.id, d.approve, name), "decide discount");
}

export async function createReturnAction(slug: string, input: unknown) {
  return run(slug, "returns.operate", returnSchema, input, createReturn, "create return");
}
export async function createExchangeAction(slug: string, input: unknown) {
  return run(slug, "returns.operate", exchangeSchema, input, createExchange, "create exchange");
}
export async function cancelSaleAction(slug: string, input: unknown) {
  return run(slug, "sales.cancel", cancelSaleSchema, input, cancelSale, "cancel sale");
}

export type ExchangeQuote = { ok: true; creditPaise: number; totalPaise: number; differencePaise: number; lines: { label: string; quantity: number; payablePaise: number; priceKept: boolean }[] } | { ok: false; message: string };
export async function quoteExchangeAction(slug: string, input: unknown): Promise<ExchangeQuote> {
  try {
    await connectDB();
    const auth = await authorize(slug, "returns.operate");
    if (!auth.ok) return { ok: false, message: auth.message };
    const parsed = exchangeQuoteSchema.safeParse(input);
    if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the exchange." };
    const r = await quoteExchange(auth.ctx, parsed.data);
    return r.ok ? r : { ok: false, message: r.message };
  } catch (error) {
    console.error("[sales action] quote exchange", error);
    return { ok: false, message: "The amounts could not be worked out. Try again." };
  }
}

/** From the billing screen: quiet, so the cart on screen is left alone. */
export async function createCustomerAction(slug: string, input: unknown, opts: { quiet?: boolean } = {}) {
  return run(slug, "customers.manage", customerSchema, input, createCustomer, "create customer", { quiet: opts.quiet === true });
}
export async function updateCustomerAction(slug: string, id: string, input: unknown) {
  return run(slug, "customers.manage", customerSchema.extend({ id: objectIdString }), { ...(input as object), id }, (ctx, { id: customerId, ...d }) => updateCustomer(ctx, customerId, d), "update customer");
}
export async function saveBillingSettingsAction(slug: string, input: unknown) {
  return run(slug, "settings.manage", billingSettingsSchema, input, saveBillingSettings, "billing settings");
}
