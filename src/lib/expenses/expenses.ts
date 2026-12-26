import "server-only";
import { Types } from "mongoose";
import { formatPaise, normalizeKey } from "@/lib/inventory/constants";
import { formatDate } from "@/lib/purchases/constants";
import { oid, shopToday } from "@/lib/purchases/common";
import { audit } from "@/lib/rbac/audit";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { roleSeesAllBranches } from "@/lib/rbac/permissions";
import { nextNumbers } from "@/models/Counter";
import { Expense, ExpenseCategory, type ExpenseCategoryDoc, type ExpenseDoc } from "@/models/Expense";
import type { z } from "zod";
import { EARLIEST_EXPENSE, EXPENSE_METHODS, STARTER_CATEGORIES, type ExpenseStatus } from "./constants";
import type { createExpenseSchema, decideExpenseSchema, editExpenseSchema, expenseCategorySchema, ExpenseInput } from "./validation";

/**
 * Recording expenses. Every function checks the member's branches and
 * permissions itself; the page only decides what to show.
 *
 * An expense by someone who may approve counts at once. Anyone else's waits
 * for approval and counts nowhere until then.
 */

export type ExpenseOutcome = { ok: true; id: string; message: string } | { ok: false; message: string; field?: string; code?: "duplicate" };
const fail = (message: string, field?: string): ExpenseOutcome => ({ ok: false, message, field });

export const mayViewExpenses = (ctx: WorkspaceContext) => can(ctx, "expenses.view") || can(ctx, "expenses.manage");
export const mayApprove = (ctx: WorkspaceContext) => can(ctx, "expenses.approve");
export const maySeeSalaries = (ctx: WorkspaceContext) => can(ctx, "expenses.salaries");

/** The expenses this member may see: their shop, their branches, and salaries only when allowed. */
export function expenseScope(ctx: WorkspaceContext): Record<string, unknown> {
  return {
    shopId: ctx.shop.id,
    // Expenses of the whole shop have no branch, so only people who see every branch see them.
    ...(roleSeesAllBranches(ctx.role) ? {} : { branchId: { $in: ctx.branches.map((b) => oid(b.id)) } }),
    ...(maySeeSalaries(ctx) ? {} : { restricted: { $ne: true } }),
    ...(mayViewExpenses(ctx) ? {} : { _id: null }),
    // Recording alone shows a member only what they recorded.
    ...(can(ctx, "expenses.view") ? {} : { createdBy: oid(ctx.userId) }),
  };
}

// --- Categories -------------------------------------------------------------------

export async function listExpenseCategories(ctx: WorkspaceContext, includeArchived = false) {
  const shopId = ctx.shop.id;
  if (!(await ExpenseCategory.exists({ shopId }))) {
    // Upserts, so two people opening the page at once add each category once.
    await ExpenseCategory.bulkWrite(STARTER_CATEGORIES.map((c) => ({ updateOne: { filter: { shopId, key: normalizeKey(c.name) }, update: { $setOnInsert: { name: c.name, kind: c.kind ?? "operating", restricted: Boolean(c.restricted), status: "active" } }, upsert: true } })));
  }
  const rows = await ExpenseCategory.find({ shopId, ...(includeArchived ? {} : { status: "active" as const }), ...(maySeeSalaries(ctx) ? {} : { restricted: { $ne: true } }) })
    .collation({ locale: "en" })
    .sort({ status: 1, name: 1 })
    .lean();
  return rows.map((c) => ({ id: String(c._id), name: c.name, kind: c.kind, restricted: c.restricted, status: c.status }));
}
export type ExpenseCategoryRow = Awaited<ReturnType<typeof listExpenseCategories>>[number];

export async function saveExpenseCategory(ctx: WorkspaceContext, input: z.output<typeof expenseCategorySchema>): Promise<ExpenseOutcome> {
  if (!mayApprove(ctx)) return fail("Only the shop owner can change expense categories.");
  const shopId = ctx.shop.id;
  const key = normalizeKey(input.name);
  const twin = await ExpenseCategory.findOne({ shopId, key, ...(input.id ? { _id: { $ne: oid(input.id) } } : {}) }).lean();
  if (twin) return fail(twin.status === "archived" ? `${twin.name} exists but is archived. Bring it back instead.` : `${twin.name} is already in the list.`, "name");
  const values = { name: input.name, key, kind: input.kind, restricted: input.restricted, status: input.archived ? ("archived" as const) : ("active" as const) };
  let doc: ExpenseCategoryDoc | null;
  try {
    doc = input.id ? await ExpenseCategory.findOneAndUpdate({ _id: oid(input.id), shopId }, { $set: values }, { returnDocument: "after" }).lean() : (await ExpenseCategory.create({ shopId, ...values })).toObject();
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return fail(`${input.name} is already in the list.`, "name");
    throw error;
  }
  if (!doc) return fail("This category was not found.");
  // Hiding a category as private has to cover what was already recorded in it. Its kind stays as it was on past expenses.
  if (input.id) await Expense.updateMany({ shopId, categoryId: doc._id }, { $set: { restricted: doc.restricted, categoryName: doc.name } });
  await audit({ shopId, actorId: ctx.userId, action: "expense.changed", targetType: "expense", targetId: String(doc._id), targetLabel: `expense category ${doc.name}`, details: { change: input.id ? (input.archived ? "archived" : "changed") : "added" } });
  return { ok: true, id: String(doc._id), message: input.archived ? `${doc.name} is archived.` : `${doc.name} is saved.` };
}

// --- Recording --------------------------------------------------------------------

/** Checks category, branch and date, and returns the fields to store. */
async function resolve(ctx: WorkspaceContext, input: ExpenseInput) {
  const category = await ExpenseCategory.findOne({ _id: oid(input.categoryId), shopId: ctx.shop.id }).lean();
  if (!category || (category.restricted && !maySeeSalaries(ctx))) return fail("Choose a category from the list.", "categoryId") as Extract<ExpenseOutcome, { ok: false }>;
  let branch: { id: string; name: string } | null = null;
  if (input.branchId) {
    branch = ctx.branches.find((b) => b.id === input.branchId) ?? null;
    if (!branch) return fail("Choose one of your branches.", "branchId") as Extract<ExpenseOutcome, { ok: false }>;
  } else if (!roleSeesAllBranches(ctx.role)) return fail("Choose the branch this was spent on.", "branchId") as Extract<ExpenseOutcome, { ok: false }>;
  const today = await shopToday(ctx);
  if (input.date > today) return fail("The date cannot be in the future.", "date") as Extract<ExpenseOutcome, { ok: false }>;
  if (input.date < EARLIEST_EXPENSE) return fail("Check the year of this date.", "date") as Extract<ExpenseOutcome, { ok: false }>;
  return {
    ok: true as const,
    category,
    fields: {
      title: input.title,
      amountPaise: input.amount,
      date: input.date,
      method: input.method,
      reference: input.reference,
      payee: input.payee,
      description: input.description,
      branchId: branch ? oid(branch.id) : null,
      branchName: branch?.name ?? "Whole shop",
      categoryId: category._id,
      categoryName: category.name,
      kind: category.kind,
      restricted: category.restricted,
    },
  };
}

const event = (ctx: WorkspaceContext, name: string, action: string, note = "") => ({ at: new Date(), byId: oid(ctx.userId), byName: name, action, note });
const log = (ctx: WorkspaceContext, e: Pick<ExpenseDoc, "_id" | "number" | "restricted" | "title">, change: string) =>
  audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "expense.changed", targetType: "expense", targetId: String(e._id), targetLabel: e.restricted ? `expense ${e.number}` : `expense ${e.number} (${e.title})`, details: { change } });

export async function createExpense(ctx: WorkspaceContext, input: z.output<typeof createExpenseSchema>, name: string): Promise<ExpenseOutcome> {
  if (!can(ctx, "expenses.manage")) return fail("You do not have permission to record expenses.");
  const shopId = ctx.shop.id;
  const done = await Expense.findOne({ shopId, requestKey: input.requestKey }).lean();
  if (done) return { ok: true, id: String(done._id), message: `${done.number} is recorded.` };
  const r = await resolve(ctx, input);
  if (!r.ok) return r;
  if (r.category.status !== "active") return fail(`${r.category.name} is archived. Choose another category.`, "categoryId");
  if (!input.confirmed) {
    const twin = await Expense.findOne({ shopId, date: input.date, amountPaise: input.amount, categoryId: r.category._id, branchId: r.fields.branchId, status: { $in: ["pending", "approved"] } }).lean();
    if (twin) return { ok: false, code: "duplicate", message: `${twin.number} is already recorded for ${formatPaise(input.amount)} on ${formatDate(input.date)} under ${r.category.name}. Record this one only if it is a separate expense.` };
  }
  const approved = mayApprove(ctx);
  const number = `EXP-${String(await nextNumbers(`EXP:${shopId}`)).padStart(4, "0")}`;
  try {
    const doc = await Expense.create({
      shopId,
      number,
      requestKey: input.requestKey,
      ...r.fields,
      status: approved ? "approved" : "pending",
      decidedByName: approved ? name : "",
      decidedAt: approved ? new Date() : null,
      createdBy: oid(ctx.userId),
      createdByName: name,
      history: [event(ctx, name, approved ? "Recorded and approved" : "Recorded, waiting for approval")],
    });
    await log(ctx, doc, "recorded");
    return { ok: true, id: String(doc._id), message: approved ? `${number} is recorded.` : `${number} is recorded and waits for the owner's approval.` };
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const same = await Expense.findOne({ shopId, requestKey: input.requestKey }).lean();
    if (!same) throw error;
    return { ok: true, id: String(same._id), message: `${same.number} is recorded.` };
  }
}

const isMine = (ctx: WorkspaceContext, e: Pick<ExpenseDoc, "createdBy">) => String(e.createdBy) === ctx.userId;
/** Approvers change anything not cancelled; others only what they recorded, until it is approved. */
export const mayEdit = (ctx: WorkspaceContext, e: Pick<ExpenseDoc, "createdBy" | "status">) =>
  e.status !== "cancelled" && can(ctx, "expenses.manage") && (mayApprove(ctx) || (isMine(ctx, e) && (e.status === "pending" || e.status === "rejected")));

const find = (ctx: WorkspaceContext, id: string) => Expense.findOne({ ...expenseScope(ctx), $and: [{ _id: oid(id) }] }).lean();

export async function editExpense(ctx: WorkspaceContext, input: z.output<typeof editExpenseSchema>, name: string): Promise<ExpenseOutcome> {
  const e = await find(ctx, input.id);
  if (!e) return fail("This expense was not found.");
  if (!mayEdit(ctx, e)) return fail(e.status === "cancelled" ? "A cancelled expense cannot be changed." : "This expense is approved. Ask the shop owner to change it.");
  const r = await resolve(ctx, input);
  if (!r.ok) return r;
  const show = (k: string, v: unknown) => (k === "amountPaise" ? formatPaise(v as number) : k === "date" ? formatDate(v as string) : k === "method" ? EXPENSE_METHODS.find((m) => m.value === v)?.label : String(v || "empty"));
  const names = { title: "title", amountPaise: "amount", date: "date", method: "payment method", reference: "reference", payee: "paid to", description: "description", branchName: "branch", categoryName: "category" } as const;
  const changes = (Object.keys(names) as (keyof typeof names)[]).filter((k) => e[k] !== r.fields[k]).map((k) => `${names[k]} from ${show(k, e[k])} to ${show(k, r.fields[k])}`);
  if (!changes.length) return { ok: true, id: input.id, message: "Nothing was changed." };
  const again = e.status === "rejected";
  const saved = await Expense.updateOne(
    { _id: e._id, shopId: ctx.shop.id, revision: input.revision, status: e.status },
    { $set: { ...r.fields, ...(again ? { status: "pending", statusReason: "" } : {}) }, $inc: { revision: 1 }, $push: { history: event(ctx, name, again ? "Changed and sent for approval again" : "Changed", [changes.join("; "), input.note].filter(Boolean).join(". ")) } },
  );
  if (!saved.modifiedCount) return fail("Someone else changed this expense just now. Open it again to see the latest.");
  await log(ctx, { ...e, ...r.fields }, "changed");
  return { ok: true, id: input.id, message: `${e.number} is updated.` };
}

export async function decideExpense(ctx: WorkspaceContext, input: z.output<typeof decideExpenseSchema>, name: string): Promise<ExpenseOutcome> {
  const e = await find(ctx, input.id);
  if (!e) return fail("This expense was not found.");
  const { decision, reason } = input;
  const own = decision === "cancel" && e.status === "pending" && isMine(ctx, e) && can(ctx, "expenses.manage");
  if (!mayApprove(ctx) && !own) return fail("Only the shop owner can do that.");
  const from: ExpenseStatus[] = decision === "cancel" ? ["pending", "approved", "rejected"] : ["pending"];
  if (!from.includes(e.status)) return fail(e.status === "cancelled" ? "This expense is already cancelled." : "This expense has already been decided.");
  if (decision !== "approve" && reason.length < 3) return fail("Give a short reason.", "reason");
  const status: ExpenseStatus = decision === "approve" ? "approved" : decision === "reject" ? "rejected" : "cancelled";
  const word = { approve: "Approved", reject: "Not approved", cancel: "Cancelled" }[decision];
  const saved = await Expense.updateOne(
    { _id: e._id, shopId: ctx.shop.id, status: e.status, revision: e.revision },
    { $set: { status, statusReason: reason, decidedByName: name, decidedAt: new Date() }, $inc: { revision: 1 }, $push: { history: event(ctx, name, word, reason) } },
  );
  if (!saved.modifiedCount) return fail("Someone else changed this expense just now. Open it again to see the latest.");
  await log(ctx, e, word.toLowerCase());
  return { ok: true, id: input.id, message: { approve: `${e.number} is approved.`, reject: `${e.number} is not approved.`, cancel: `${e.number} is cancelled and no longer counts in reports.` }[decision] };
}

// --- Reading ----------------------------------------------------------------------

export type ExpenseFilters = { q?: string; status?: string; category?: string; branch?: string; method?: string; from?: string; to?: string; page?: number };
const PAGE = 25;
const id = (v: string | undefined) => (v && Types.ObjectId.isValid(v) ? oid(v) : null);

export function expenseMatch(ctx: WorkspaceContext, f: ExpenseFilters): Record<string, unknown> {
  const and: Record<string, unknown>[] = [];
  if (f.q?.trim()) {
    const rx = new RegExp(f.q.trim().slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    and.push({ $or: ["title", "payee", "number", "reference", "categoryName"].map((k) => ({ [k]: rx })) });
  }
  if (f.status) and.push({ status: f.status });
  const category = id(f.category);
  if (category) and.push({ categoryId: category });
  if (f.branch === "shop") and.push({ branchId: null });
  else if (id(f.branch)) and.push({ branchId: id(f.branch) });
  if (f.method) and.push({ method: f.method });
  if (f.from) and.push({ date: { $gte: f.from } });
  if (f.to) and.push({ date: { $lte: f.to } });
  return { ...expenseScope(ctx), ...(and.length ? { $and: and } : {}) };
}

export async function listExpenses(ctx: WorkspaceContext, f: ExpenseFilters) {
  const match = expenseMatch(ctx, f);
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(f.page) || 1)));
  const [total, rows, sums] = await Promise.all([
    Expense.countDocuments(match),
    Expense.find(match).select("-history -requestKey").sort({ date: -1, createdAt: -1 }).skip((page - 1) * PAGE).limit(PAGE).lean(),
    Expense.aggregate<{ _id: { status: ExpenseStatus; kind: string }; paise: number; n: number }>([{ $match: match }, { $group: { _id: { status: "$status", kind: "$kind" }, paise: { $sum: "$amountPaise" }, n: { $sum: 1 } } }]),
  ]);
  const sum = (status: ExpenseStatus, kind?: string) => sums.filter((s) => s._id.status === status && (!kind || s._id.kind === kind)).reduce((t, s) => ({ paise: t.paise + s.paise, n: t.n + s.n }), { paise: 0, n: 0 });
  return { total, page, pages: Math.max(1, Math.ceil(total / PAGE)), rows: rows.map((r) => ({ ...view(r) })), sums: { operating: sum("approved", "operating"), capital: sum("approved", "capital"), pending: sum("pending") } };
}

const view = (e: Omit<ExpenseDoc, "history" | "requestKey">) => ({
  id: String(e._id),
  number: e.number,
  title: e.title,
  amountPaise: e.amountPaise,
  date: e.date,
  method: e.method,
  reference: e.reference,
  payee: e.payee,
  description: e.description,
  branchId: e.branchId ? String(e.branchId) : "",
  branchName: e.branchName,
  categoryId: String(e.categoryId),
  categoryName: e.categoryName,
  kind: e.kind,
  restricted: e.restricted,
  status: e.status,
  statusReason: e.statusReason,
  createdByName: e.createdByName,
  revision: e.revision,
  // Where a file is kept stays on the server; people open it through the app.
  receipts: e.receipts.map((r) => ({ id: String(r.id), name: r.name, format: r.format, bytes: r.bytes })),
});
export type ExpenseView = ReturnType<typeof view>;

export async function getExpense(ctx: WorkspaceContext, expenseId: string) {
  if (!Types.ObjectId.isValid(expenseId)) return null;
  const e = await find(ctx, expenseId);
  if (!e) return null;
  return {
    expense: view(e),
    history: e.history.map((h) => ({ at: h.at.toISOString(), byName: h.byName, action: h.action, note: h.note })).reverse(),
    may: { edit: mayEdit(ctx, e), decide: mayApprove(ctx) && e.status === "pending", cancel: e.status !== "cancelled" && (mayApprove(ctx) || (e.status === "pending" && isMine(ctx, e) && can(ctx, "expenses.manage"))) },
  };
}
export type ExpenseDetail = NonNullable<Awaited<ReturnType<typeof getExpense>>>;
