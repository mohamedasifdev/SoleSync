import "server-only";
import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

/**
 * Links a user to a shop with a role. Owners see every branch; managers and
 * staff only the branches in branchIds. "suspended" is shown as Deactivated.
 */
const membershipSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    role: { type: String, enum: ["owner", "manager", "staff"], required: true },
    status: { type: String, enum: ["active", "suspended"], default: "active" },
    branchIds: { type: [{ type: Schema.Types.ObjectId, ref: "Branch" }], default: [] },
    /** Permissions the owner gave this member on top of the role; only those the role may be given count (GRANTABLE). */
    extraPermissions: { type: [String], default: [] },
    invitedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true },
);

membershipSchema.index({ shopId: 1, userId: 1 }, { unique: true });
membershipSchema.index({ shopId: 1, role: 1, status: 1 });

export type MembershipDoc = InferSchemaType<typeof membershipSchema> & { _id: mongoose.Types.ObjectId };

export const ShopMembership: Model<MembershipDoc> =
  (mongoose.models.ShopMembership as Model<MembershipDoc> | undefined) ??
  mongoose.model<MembershipDoc>("ShopMembership", membershipSchema);
