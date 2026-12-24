import "server-only";
import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

/**
 * An invitation to join a shop. The raw token is only ever emailed; the
 * database keeps its SHA-256 hash. "expired" is not stored: a pending
 * invitation past expiresAt is expired.
 */
const invitationSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    role: { type: String, enum: ["manager", "staff"], required: true },
    branchIds: { type: [{ type: Schema.Types.ObjectId, ref: "Branch" }], default: [] },
    tokenHash: { type: String, required: true, unique: true },
    status: { type: String, enum: ["pending", "accepted", "revoked"], default: "pending" },
    expiresAt: { type: Date, required: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    sendCount: { type: Number, default: 1 },
    lastSentAt: { type: Date, default: () => new Date() },
    acceptedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    acceptedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// One open invitation per email per shop.
invitationSchema.index({ shopId: 1, email: 1 }, { unique: true, partialFilterExpression: { status: "pending" } });
invitationSchema.index({ shopId: 1, createdAt: -1 });
invitationSchema.index({ email: 1, status: 1 });

export type InvitationDoc = InferSchemaType<typeof invitationSchema> & { _id: mongoose.Types.ObjectId };

export const Invitation: Model<InvitationDoc> =
  (mongoose.models.Invitation as Model<InvitationDoc> | undefined) ??
  mongoose.model<InvitationDoc>("Invitation", invitationSchema);
