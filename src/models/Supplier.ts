import "server-only";
import mongoose, { Schema, type Model, type Types } from "mongoose";

/**
 * A supplier of one shop. Balances are not stored here: they are the sum of
 * the supplier's ledger entries. lockToken/lockedUntil is the short lease a
 * purchase operation holds, so two operations on one supplier never interleave.
 */
const supplierSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    name: { type: String, required: true, trim: true },
    /** normalizeKey(name), unique per shop. */
    nameKey: { type: String, required: true },
    contactPerson: { type: String, default: "" },
    mobile: { type: String, default: "" },
    altMobile: { type: String, default: "" },
    email: { type: String, default: "" },
    gstin: { type: String, default: "" },
    pan: { type: String, default: "" },
    billingAddress: { type: String, default: "" },
    shippingAddress: { type: String, default: "" },
    paymentTermDays: { type: Number, default: 0 },
    creditLimit: { type: Number, default: 0 },
    openingBalance: { type: Number, default: 0 },
    notes: { type: String, default: "" },
    status: { type: String, enum: ["active", "inactive"], default: "active" },
    archivedAt: { type: Date, default: null },
    requestKey: { type: String, required: true },
    lockToken: { type: String, default: "" },
    lockedUntil: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);

supplierSchema.index({ shopId: 1, nameKey: 1 }, { unique: true });
supplierSchema.index({ shopId: 1, requestKey: 1 }, { unique: true });
supplierSchema.index({ shopId: 1, archivedAt: 1, status: 1 });

export type SupplierDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  name: string;
  nameKey: string;
  contactPerson: string;
  mobile: string;
  altMobile: string;
  email: string;
  gstin: string;
  pan: string;
  billingAddress: string;
  shippingAddress: string;
  paymentTermDays: number;
  creditLimit: number;
  openingBalance: number;
  notes: string;
  status: "active" | "inactive";
  archivedAt: Date | null;
  requestKey: string;
  lockToken: string;
  lockedUntil: Date | null;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export const Supplier: Model<SupplierDoc> = (mongoose.models.Supplier as Model<SupplierDoc> | undefined) ?? mongoose.model<SupplierDoc>("Supplier", supplierSchema);
