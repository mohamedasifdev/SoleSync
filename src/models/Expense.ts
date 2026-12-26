import "server-only";
import mongoose, { Schema, type Model, type Types } from "mongoose";
import type { ExpenseKind, ExpenseMethod, ExpenseStatus } from "@/lib/expenses/constants";

/**
 * What the shop spends on running itself. Goods bought for sale and payments
 * to suppliers are recorded under Purchases and never here, so no rupee is
 * counted twice.
 *
 * An expense is never deleted. A mistake is corrected with the change kept in
 * `history`, or the expense is cancelled with a reason; only approved expenses
 * count in reports. Money is integer paise; dates are the shop's business dates.
 */

const ref = { type: Schema.Types.ObjectId, required: true } as const;
const str = { type: String, default: "" } as const;

export type ExpenseCategoryDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  name: string;
  key: string;
  /** "capital": equipment and fittings that last for years. Kept out of operating expenses. */
  kind: ExpenseKind;
  /** Salaries and the like: only for members who may see them. */
  restricted: boolean;
  status: "active" | "archived";
  createdAt: Date;
  updatedAt: Date;
};

const categorySchema = new Schema(
  {
    shopId: ref,
    name: { type: String, required: true, trim: true, maxlength: 60 },
    key: { type: String, required: true },
    kind: { type: String, enum: ["operating", "capital"], default: "operating" },
    restricted: { type: Boolean, default: false },
    status: { type: String, enum: ["active", "archived"], default: "active" },
  },
  { timestamps: true },
);
categorySchema.index({ shopId: 1, key: 1 }, { unique: true });

export type ExpenseReceipt = { id: Types.ObjectId; publicId: string; format: string; name: string; bytes: number; byName: string; at: Date };
export type ExpenseEvent = { at: Date; byId: Types.ObjectId; byName: string; action: string; note: string };

export type ExpenseDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  number: string;
  requestKey: string;
  /** null: an expense of the whole shop, not of one branch. */
  branchId: Types.ObjectId | null;
  branchName: string;
  categoryId: Types.ObjectId;
  categoryName: string;
  kind: ExpenseKind;
  restricted: boolean;
  title: string;
  amountPaise: number;
  date: string;
  method: ExpenseMethod;
  reference: string;
  payee: string;
  description: string;
  receipts: ExpenseReceipt[];
  status: ExpenseStatus;
  statusReason: string;
  decidedByName: string;
  decidedAt: Date | null;
  createdBy: Types.ObjectId;
  createdByName: string;
  /** Raised by every change, so two people cannot overwrite each other. */
  revision: number;
  history: ExpenseEvent[];
  createdAt: Date;
  updatedAt: Date;
};

const expenseSchema = new Schema(
  {
    shopId: ref,
    number: { type: String, required: true },
    requestKey: { type: String, required: true },
    branchId: { type: Schema.Types.ObjectId, default: null },
    branchName: str,
    categoryId: ref,
    categoryName: str,
    kind: { type: String, enum: ["operating", "capital"], default: "operating" },
    restricted: { type: Boolean, default: false },
    title: { type: String, required: true, maxlength: 120 },
    amountPaise: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
    date: { type: String, required: true },
    method: { type: String, enum: ["cash", "upi", "card", "bank"], required: true },
    reference: str,
    payee: str,
    description: str,
    receipts: [{ _id: false, id: ref, publicId: { type: String, required: true }, format: str, name: str, bytes: { type: Number, default: 0 }, byName: str, at: Date }],
    status: { type: String, enum: ["pending", "approved", "rejected", "cancelled"], required: true },
    statusReason: str,
    decidedByName: str,
    decidedAt: { type: Date, default: null },
    createdBy: ref,
    createdByName: str,
    revision: { type: Number, default: 0 },
    history: [{ _id: false, at: Date, byId: ref, byName: str, action: str, note: str }],
  },
  { timestamps: true },
);
expenseSchema.index({ shopId: 1, number: 1 }, { unique: true });
expenseSchema.index({ shopId: 1, requestKey: 1 }, { unique: true });
expenseSchema.index({ shopId: 1, date: -1, createdAt: -1 });
expenseSchema.index({ shopId: 1, branchId: 1, date: -1 });
expenseSchema.index({ shopId: 1, status: 1, date: -1 });
expenseSchema.pre(/^(delete|findOneAndDelete|replace|findOneAndReplace)/, function refuse() {
  throw new Error("Expenses are permanent records. Cancel the expense instead.");
});

export const ExpenseCategory: Model<ExpenseCategoryDoc> = (mongoose.models.ExpenseCategory as Model<ExpenseCategoryDoc> | undefined) ?? (mongoose.model("ExpenseCategory", categorySchema) as unknown as Model<ExpenseCategoryDoc>);
export const Expense: Model<ExpenseDoc> = (mongoose.models.Expense as Model<ExpenseDoc> | undefined) ?? (mongoose.model("Expense", expenseSchema) as unknown as Model<ExpenseDoc>);
