"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { createExpense, decideExpense, editExpense, saveExpenseCategory } from "@/lib/expenses/expenses";
import { addReceipt, removeReceipt } from "@/lib/expenses/receipts";
import { createExpenseSchema, decideExpenseSchema, editExpenseSchema, expenseCategorySchema } from "@/lib/expenses/validation";
import { objectIdString } from "@/lib/inventory/validation";
import { actorName } from "@/lib/purchases/common";
import { authorize, type WorkspaceContext } from "@/lib/rbac/context";
import type { Permission } from "@/lib/rbac/permissions";

/** Expense server actions. Each authorizes, validates, then calls the shop-scoped service, which checks branch, owner and status. */

export type ExpenseResult = { ok: boolean; message?: string; id?: string; code?: "duplicate"; fieldErrors?: Record<string, string | undefined> };
type Outcome = { ok: boolean; message: string; id?: string; field?: string; code?: "duplicate" };

async function run<S extends z.ZodType>(slug: unknown, permission: Permission, schema: S, input: unknown, op: (ctx: WorkspaceContext, data: z.output<S>, name: string) => Promise<Outcome>, label: string): Promise<ExpenseResult> {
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
    if (r.ok) refresh();
    return { ok: r.ok, message: r.message, id: r.id, code: r.code, fieldErrors: r.field ? { [r.field]: r.message } : undefined };
  } catch (error) {
    console.error(`[expense action] ${label}`, error);
    return { ok: false, message: "Something went wrong while saving. Try again; nothing will be recorded twice." };
  }
}

export async function createExpenseAction(slug: string, input: unknown) {
  return run(slug, "expenses.manage", createExpenseSchema, input, createExpense, "create");
}
export async function editExpenseAction(slug: string, input: unknown) {
  return run(slug, "expenses.manage", editExpenseSchema, input, editExpense, "edit");
}
export async function decideExpenseAction(slug: string, input: unknown) {
  return run(slug, "expenses.manage", decideExpenseSchema, input, decideExpense, "decide");
}
export async function saveExpenseCategoryAction(slug: string, input: unknown) {
  return run(slug, "expenses.approve", expenseCategorySchema, input, saveExpenseCategory, "category");
}
export async function addExpenseReceiptAction(slug: string, id: string, form: FormData) {
  return run(slug, "expenses.manage", z.object({ id: objectIdString }), { id }, (ctx, d, name) => addReceipt(ctx, d.id, form.get("file"), name), "add receipt");
}
export async function removeExpenseReceiptAction(slug: string, id: string, receiptId: string) {
  return run(slug, "expenses.manage", z.object({ id: objectIdString, receiptId: objectIdString }), { id, receiptId }, (ctx, d, name) => removeReceipt(ctx, d.id, d.receiptId, name), "remove receipt");
}
