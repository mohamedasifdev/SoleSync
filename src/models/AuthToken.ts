import "server-only";
import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

export const TOKEN_TYPES = ["verify-email", "reset-password", "link-google"] as const;
export type TokenType = (typeof TOKEN_TYPES)[number];

/**
 * Single-use, expiring tokens. Only a SHA-256 hash of the token is stored,
 * so a database leak does not expose usable links. MongoDB's TTL monitor
 * removes expired documents; expiry is also checked on every read.
 */
const authTokenSchema = new Schema(
  {
    tokenHash: { type: String, required: true, unique: true },
    type: { type: String, enum: TOKEN_TYPES, required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    /** Pending Google identity, only for link-google tokens. */
    google: {
      type: new Schema({ id: String, name: String, image: String }, { _id: false }),
      default: undefined,
    },
    /** Failed password attempts against a link-google token. */
    attempts: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

authTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
authTokenSchema.index({ userId: 1, type: 1 });

export type AuthTokenDoc = InferSchemaType<typeof authTokenSchema> & { _id: mongoose.Types.ObjectId };

export const AuthToken: Model<AuthTokenDoc> =
  (mongoose.models.AuthToken as Model<AuthTokenDoc> | undefined) ??
  mongoose.model<AuthTokenDoc>("AuthToken", authTokenSchema);
