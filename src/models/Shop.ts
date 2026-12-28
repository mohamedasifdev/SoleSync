import "server-only";
import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

const logoSchema = new Schema(
  { url: { type: String, required: true }, publicId: { type: String, required: true }, width: Number, height: Number },
  { _id: false },
);

const shopSchema = new Schema(
  {
    /** Human-readable unique shop id, e.g. SS-7K3QX2. */
    shopCode: { type: String, required: true, unique: true },
    /** Unique workspace slug used in /w/[slug]. */
    slug: { type: String, required: true, unique: true, lowercase: true },
    /**
     * Owner. Unique for now: one shop per owner, which is also what makes
     * workspace creation safe to retry (a second attempt finds the first shop).
     */
    ownerId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    business: {
      shopName: { type: String, required: true },
      ownerName: { type: String, required: true },
      email: { type: String, required: true },
      mobile: { type: String, required: true },
      businessType: { type: String, enum: ["retail", "wholesale", "both"], required: true },
      gstStatus: { type: String, enum: ["registered", "composition", "unregistered"], required: true },
      gstin: { type: String, default: "" },
    },
    address: {
      street: { type: String, required: true },
      city: { type: String, required: true },
      district: { type: String, required: true },
      state: { type: String, required: true },
      country: { type: String, required: true, default: "India" },
      pincode: { type: String, required: true },
    },
    branding: {
      displayName: { type: String, required: true },
      accentColor: { type: String, default: "" },
      /** Cloudinary asset; null means the initials logo is used. */
      logo: { type: logoSchema, default: null },
    },
    preferences: {
      language: { type: String, enum: ["en", "ta"], default: "en" },
      currency: { type: String, default: "INR" },
      timezone: { type: String, default: "Asia/Kolkata" },
      upiId: { type: String, default: "" },
      branchMode: { type: String, enum: ["single", "multi"], default: "single" },
    },
    /** Billing rules set by the owner (src/lib/sales/constants.ts). Absent until first saved: the defaults apply. */
    billing: { type: Schema.Types.Mixed, default: null },
    /** How invoices and receipts look (src/lib/receipts/settings.ts). Absent until first saved. */
    receipts: { type: Schema.Types.Mixed, default: null },
    /** When stock counts as slow, dead or too much (src/lib/reports/settings.ts). Absent until first saved. */
    analytics: { type: Schema.Types.Mixed, default: null },
    /** Offline billing rules (src/lib/offline/settings.ts). Absent until first saved: offline billing is off. */
    offline: { type: Schema.Types.Mixed, default: null },
    /** The AI assistant (src/lib/ai/settings.ts). Absent until first saved: the assistant is off. */
    ai: { type: Schema.Types.Mixed, default: null },
    /** Buying rules, dated events and picture search (src/lib/intelligence/settings.ts). Absent until first saved. */
    intelligence: { type: Schema.Types.Mixed, default: null },
    /** Set by a super admin. Members of a suspended shop cannot open it. */
    status: { type: String, enum: ["active", "suspended"], default: "active" },
    /** "in_progress" only while the creation steps run; a retry finishes it. */
    onboardingStatus: { type: String, enum: ["in_progress", "completed"], default: "in_progress" },
  },
  { timestamps: true },
);

export type ShopDoc = InferSchemaType<typeof shopSchema> & { _id: mongoose.Types.ObjectId };

export const Shop: Model<ShopDoc> =
  (mongoose.models.Shop as Model<ShopDoc> | undefined) ?? mongoose.model<ShopDoc>("Shop", shopSchema);
