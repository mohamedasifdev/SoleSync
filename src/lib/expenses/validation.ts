import { z } from "zod";
import { rupeesToPaise } from "@/lib/inventory/constants";
import { isDay } from "@/lib/reports/period";
import { MAX_EXPENSE_PAISE } from "./constants";

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Invalid id.");
const text = (max: number, label: string) => z.string().trim().max(max, `${label} can be up to ${max} characters.`);

/** Whether some digits are a payment card number (13 to 19 digits that pass the card check). */
export function hasCardNumber(value: string) {
  for (const m of value.matchAll(/\d(?:[ -]?\d){12,18}/g)) {
    const digits = m[0].replace(/\D/g, "");
    let sum = 0;
    [...digits].reverse().forEach((c, i) => {
      const n = Number(c) * (i % 2 ? 2 : 1);
      sum += n > 9 ? n - 9 : n;
    });
    if (sum % 10 === 0) return true;
  }
  return false;
}
const safe = (max: number, label: string) => text(max, label).refine((v) => !hasCardNumber(v), "Do not enter a full card number. The last four digits are enough.").default("");

export const expenseSchema = z.object({
  title: text(120, "The title").min(2, "Enter what was paid for.").refine((v) => !hasCardNumber(v), "Do not enter a card number."),
  categoryId: objectId.or(z.literal("")).refine((v) => v !== "", "Choose a category."),
  amount: z.string().transform((v, ctx) => {
    const paise = rupeesToPaise(v);
    if (!paise) ctx.addIssue({ code: "custom", message: "Enter an amount in rupees, such as 1250 or 1250.50." });
    else if (paise > MAX_EXPENSE_PAISE) ctx.addIssue({ code: "custom", message: "That amount is too large." });
    return paise ?? 0;
  }),
  date: z.string().refine(isDay, "Choose the date it was paid."),
  /** "": the whole shop. */
  branchId: objectId.or(z.literal("")),
  method: z.enum(["cash", "upi", "card", "bank"], "Choose how it was paid."),
  reference: safe(80, "The reference"),
  payee: safe(120, "The name"),
  description: safe(500, "The description"),
});
export type ExpenseInput = z.output<typeof expenseSchema>;

export const createExpenseSchema = expenseSchema.extend({ requestKey: z.string().min(8).max(80), /** Set after the warning about a similar expense. */ confirmed: z.boolean().default(false) });
export const editExpenseSchema = expenseSchema.extend({ id: objectId, revision: z.number().int().min(0), note: safe(200, "The note") });
export const decideExpenseSchema = z.object({ id: objectId, decision: z.enum(["approve", "reject", "cancel"]), reason: safe(200, "The reason") });
export const expenseCategorySchema = z.object({
  id: objectId.or(z.literal("")).default(""),
  name: text(60, "The name").min(2, "Enter a name."),
  kind: z.enum(["operating", "capital"]).default("operating"),
  restricted: z.boolean().default(false),
  archived: z.boolean().default(false),
});
