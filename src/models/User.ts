import "server-only";
import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
    /** Set once the user proves they own the address (email link or Google). */
    emailVerified: { type: Date, default: null },
    /** bcrypt hash. Never selected unless explicitly requested. Null for Google-only accounts. */
    passwordHash: { type: String, default: null, select: false },
    /** Google account subject id, set when Google is linked. */
    googleId: { type: String, default: null },
    image: { type: String, default: null },
    onboardingCompleted: { type: Boolean, default: false },
    /**
     * Incremented to revoke every existing session (logout everywhere,
     * password reset, account linking changes). Sessions carry the version
     * they were issued with and are rejected when it no longer matches.
     */
    sessionVersion: { type: Number, default: 0 },
    lastLoginAt: { type: Date, default: null },
    /**
     * Platform-level role, separate from shop roles (ShopMembership). Only
     * "super_admin" grants platform management. Granted from the command
     * line (npm run platform:role), never from the app.
     */
    platformRole: { type: String, enum: ["user", "super_admin"], default: "user" },
    /** Platform account status. Suspended accounts cannot sign in. */
    status: { type: String, enum: ["active", "suspended"], default: "active" },
  },
  { timestamps: true },
);

userSchema.index({ googleId: 1 }, { unique: true, partialFilterExpression: { googleId: { $type: "string" } } });

export type UserDoc = InferSchemaType<typeof userSchema> & { _id: mongoose.Types.ObjectId };

export const User: Model<UserDoc> =
  (mongoose.models.User as Model<UserDoc> | undefined) ?? mongoose.model<UserDoc>("User", userSchema);
