import "server-only";
import mongoose, { Schema, type Model, type Types } from "mongoose";

/**
 * The AI assistant's own records. No business records are copied here: a
 * message keeps the words that were shown and which lookups they came from, so
 * figures are always read again from the source with the reader's permissions.
 * The model's reasoning is never stored.
 */

export type AiConversationDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  userId: Types.ObjectId;
  title: string;
  lastAt: Date;
  /** Next message's place in the conversation. */
  seq: number;
  /** One answer at a time; ends by itself if a server stops halfway. */
  busyUntil: Date | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
};
const conversationSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, required: true },
    userId: { type: Schema.Types.ObjectId, required: true },
    title: { type: String, required: true, maxlength: 80 },
    lastAt: { type: Date, required: true },
    seq: { type: Number, default: 0 },
    busyUntil: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);
conversationSchema.index({ shopId: 1, userId: 1, lastAt: -1 });
conversationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type AiCall = { tool: string; input: Record<string, unknown> };
export type AiMessageDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  userId: Types.ObjectId;
  conversationId: Types.ObjectId;
  seq: number;
  role: "user" | "assistant";
  text: string;
  /** Sent by the browser with each question, so a repeated request is answered once. */
  requestId: string | null;
  status: "answered" | "stopped" | "failed";
  /** Lookups behind an answer, with dates fixed. Names only; no figures and no ids of people. */
  calls: AiCall[];
  /** What the writer could see at the time. Someone who has lost any of it can no longer read the answer. */
  access: { permissions: string[]; branches: string[] } | null;
  unmatched: string[];
  expiresAt: Date;
  createdAt: Date;
};
const messageSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, required: true },
    userId: { type: Schema.Types.ObjectId, required: true },
    conversationId: { type: Schema.Types.ObjectId, required: true },
    seq: { type: Number, required: true },
    role: { type: String, enum: ["user", "assistant"], required: true },
    text: { type: String, default: "", maxlength: 20_000 },
    requestId: { type: String, default: null },
    status: { type: String, enum: ["answered", "stopped", "failed"], default: "answered" },
    calls: { type: [{ _id: false, tool: String, input: Schema.Types.Mixed }], default: [] },
    access: { type: Schema.Types.Mixed, default: null },
    unmatched: { type: [String], default: [] },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, minimize: false },
);
messageSchema.index({ conversationId: 1, seq: 1 }, { unique: true });
messageSchema.index({ shopId: 1, userId: 1, requestId: 1 }, { unique: true, partialFilterExpression: { requestId: { $type: "string" } } });
messageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/** One row per question, for limits and costs. Holds no words of the conversation. */
export type AiUsageDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  userId: Types.ObjectId;
  role: string;
  /** Shop's own date, YYYY-MM-DD. */
  date: string;
  provider: string;
  model: string;
  /** "running", "answered", "stopped" or the error's code. */
  outcome: string;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  /** Requests to the AI service and lookups made for this question. */
  requests: number;
  lookups: number;
  /** Millionths of a US dollar, worked out from published prices; null when the price is not known. */
  costMicros: number | null;
  /** Of the AI service's free daily allowance. */
  units: number;
  ms: number;
  createdAt: Date;
};
const usageSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, required: true },
    userId: { type: Schema.Types.ObjectId, required: true },
    role: { type: String, required: true },
    date: { type: String, required: true },
    provider: { type: String, required: true },
    model: { type: String, required: true },
    outcome: { type: String, required: true },
    inputTokens: { type: Number, default: 0 },
    cachedTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    requests: { type: Number, default: 0 },
    lookups: { type: Number, default: 0 },
    costMicros: { type: Number, default: null },
    units: { type: Number, default: 0 },
    ms: { type: Number, default: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
usageSchema.index({ shopId: 1, date: 1 });
usageSchema.index({ createdAt: 1 }, { expireAfterSeconds: 400 * 86_400 });

const model = <T>(name: string, schema: Schema) => (mongoose.models[name] as Model<T> | undefined) ?? (mongoose.model(name, schema) as unknown as Model<T>);
export const AiConversation = model<AiConversationDoc>("AiConversation", conversationSchema);
export const AiMessage = model<AiMessageDoc>("AiMessage", messageSchema);
export const AiUsage = model<AiUsageDoc>("AiUsage", usageSchema);
