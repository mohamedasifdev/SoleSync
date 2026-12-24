import "server-only";
import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

/**
 * Append-only record of membership, permission, branch and platform
 * changes. shopId is null for platform-level events.
 */
const auditLogSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", default: null },
    actorId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    action: { type: String, required: true },
    targetType: { type: String, required: true },
    targetId: { type: String, required: true },
    /** Human-readable target, e.g. an email or branch name, kept as it was at the time. */
    targetLabel: { type: String, default: "" },
    details: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

auditLogSchema.index({ shopId: 1, createdAt: -1 });
auditLogSchema.index({ actorId: 1, createdAt: -1 });

export type AuditLogDoc = InferSchemaType<typeof auditLogSchema> & { _id: mongoose.Types.ObjectId };

export const AuditLog: Model<AuditLogDoc> =
  (mongoose.models.AuditLog as Model<AuditLogDoc> | undefined) ?? mongoose.model<AuditLogDoc>("AuditLog", auditLogSchema);
