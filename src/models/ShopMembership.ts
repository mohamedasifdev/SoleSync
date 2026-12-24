import "server-only";
import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

/** Links a user to a shop with a role. Roles beyond "owner" are reserved for a later phase. */
const membershipSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    role: { type: String, enum: ["owner", "manager", "staff"], required: true },
    status: { type: String, enum: ["active", "suspended"], default: "active" },
  },
  { timestamps: true },
);

membershipSchema.index({ shopId: 1, userId: 1 }, { unique: true });

export type MembershipDoc = InferSchemaType<typeof membershipSchema> & { _id: mongoose.Types.ObjectId };

export const ShopMembership: Model<MembershipDoc> =
  (mongoose.models.ShopMembership as Model<MembershipDoc> | undefined) ??
  mongoose.model<MembershipDoc>("ShopMembership", membershipSchema);
