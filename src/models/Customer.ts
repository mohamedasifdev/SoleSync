import "server-only";
import mongoose, { Schema, type Model, type Types } from "mongoose";

/**
 * A shop's customer. Private to that shop: the same person at two shops is two
 * records. One record per mobile number per shop. Bills keep their own copy of
 * these details, so editing a customer never changes a past bill.
 */
const str = { type: String, default: "" } as const;

const customerSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    /** Ten digits, as given by mobileKey(). */
    mobile: { type: String, required: true },
    email: str,
    address: str,
    gstin: str,
    notes: str,
    /** Lower-cased name, for search. */
    nameKey: str,
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);
customerSchema.index({ shopId: 1, mobile: 1 }, { unique: true });
customerSchema.index({ shopId: 1, nameKey: 1 });
customerSchema.index({ shopId: 1, updatedAt: -1 });

export type CustomerDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  name: string;
  mobile: string;
  email: string;
  address: string;
  gstin: string;
  notes: string;
  nameKey: string;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

export const Customer: Model<CustomerDoc> = (mongoose.models.Customer as Model<CustomerDoc> | undefined) ?? mongoose.model<CustomerDoc>("Customer", customerSchema);
