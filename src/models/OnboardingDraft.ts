import "server-only";
import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

/**
 * In-progress onboarding answers, one per user. Kept separate from Shop so
 * no half-filled shop record ever exists; it is deleted once the workspace
 * is created. Expires after 30 days of inactivity.
 */
const draftSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    /** Step to resume on. */
    step: { type: Number, min: 1, max: 5, default: 1 },
    /** Highest step whose answers passed validation (0 = none). */
    completedStep: { type: Number, min: 0, max: 4, default: 0 },
    business: { type: Schema.Types.Mixed, default: null },
    address: { type: Schema.Types.Mixed, default: null },
    branding: { type: Schema.Types.Mixed, default: null },
    logo: {
      type: new Schema({ url: String, publicId: String, width: Number, height: Number }, { _id: false }),
      default: null,
    },
    preferences: { type: Schema.Types.Mixed, default: null },
    expiresAt: { type: Date, default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) },
  },
  { timestamps: true },
);

draftSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type DraftDoc = InferSchemaType<typeof draftSchema> & { _id: mongoose.Types.ObjectId };

export const OnboardingDraft: Model<DraftDoc> =
  (mongoose.models.OnboardingDraft as Model<DraftDoc> | undefined) ??
  mongoose.model<DraftDoc>("OnboardingDraft", draftSchema);
