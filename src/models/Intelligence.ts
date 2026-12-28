import "server-only";
import mongoose, { Schema, type Model, type Types } from "mongoose";
import type { CellOut, Forecast, Item, Level, State } from "@/lib/intelligence/engine";
import type { Spread } from "@/lib/intelligence/models";

/**
 * What the forecasting keeps (docs/intelligence.md). Bills, stock and
 * purchases stay where they are and are only read. Everything here can be
 * worked out again, so it may be deleted at any time; no financial record
 * refers to it.
 *
 * - IntelRun: one calculation for one shop: when, on which records, with
 *   which methods, and how well they did.
 * - IntelForecast: its results, one document per product, category, branch and
 *   for the shop. A product's document holds its sizes and branches.
 * - IntelAlert: one open point to look at, and what became of it.
 * - VisualEmbedding: a product picture as 768 small numbers, for finding
 *   pictures that look alike. Not the picture itself.
 */

const id = { type: Schema.Types.ObjectId, required: true } as const;
const day = 86_400;

export type RunCounts = { bills: number; pairs: number; undone: number; products: number; withSales: number; cells: number; days: number; ignored: number; waitingBills: number; noCategory: number; noCost: number; noSupplier: number };
export type RunCheck = { runAt: Date; from: string; to: string; guess: number; low: number; high: number; real: number };
export type IntelRunDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  status: "running" | "done" | "failed";
  trigger: "manual" | "visit" | "schedule" | "script";
  by: Types.ObjectId | null;
  byName: string;
  engine: string;
  startedAt: Date;
  finishedAt: Date | null;
  /** A run that stopped without a word is given up after this. */
  leaseUntil: Date;
  /** Business dates of the records used. The forecast starts the day after `to`. */
  from: string;
  to: string;
  /** Nothing recorded after this moment was known. */
  cutoff: Date;
  counts: RunCounts | null;
  states: Record<State, number> | null;
  tests: Forecast["tests"];
  spreads: Record<Level, Spread[]> | null;
  tried: Forecast["tried"];
  events: Forecast["events"];
  replays: Forecast["replays"] | null;
  share: Forecast["share"] | null;
  /** The shop's next seven days, kept after the full results are gone, to be checked later. */
  next7: { guess: number; low: number; high: number } | null;
  /** An earlier forecast whose days are over, against what was sold. */
  check: RunCheck | null;
  ms: number;
  error: string;
};

const mixed = { type: Schema.Types.Mixed, default: null } as const;
const runSchema = new Schema(
  {
    shopId: id,
    status: { type: String, enum: ["running", "done", "failed"], required: true },
    trigger: { type: String, enum: ["manual", "visit", "schedule", "script"], required: true },
    by: { type: Schema.Types.ObjectId, default: null },
    byName: { type: String, default: "" },
    engine: { type: String, required: true },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date, default: null },
    leaseUntil: { type: Date, required: true },
    from: { type: String, default: "" },
    to: { type: String, default: "" },
    cutoff: { type: Date, required: true },
    counts: mixed,
    states: mixed,
    tests: { type: Schema.Types.Mixed, default: {} },
    spreads: mixed,
    tried: { type: Schema.Types.Mixed, default: [] },
    events: { type: Schema.Types.Mixed, default: [] },
    replays: mixed,
    share: { type: String, default: null },
    next7: mixed,
    check: mixed,
    ms: { type: Number, default: 0 },
    error: { type: String, default: "" },
  },
  { minimize: false },
);
runSchema.index({ shopId: 1, status: 1, startedAt: -1 });
// One calculation per shop at a time.
runSchema.index({ shopId: 1 }, { unique: true, partialFilterExpression: { status: "running" }, name: "one_running" });
runSchema.index({ startedAt: 1 }, { expireAfterSeconds: 400 * day });

/** What each branch adds to a product's story, so that a manager's view holds only their own branches. */
export type BranchFacts = { b: string; /** Last sale and first arrival, YYYY-MM-DD. */ last: string | null; first: string | null; s28: number; s91: number; s365: number; ly: number; disc: number };
export type IntelForecastDoc = Omit<Item, "key"> & {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  runId: Types.ObjectId;
  level: "shop" | "branch" | "category" | "product";
  key: string;
  weekly: number[];
  /** Whether it sells often enough to be judged with the steady products. */
  group: Level;
  cells: CellOut[];
  facts: BranchFacts[];
};
const forecastSchema = new Schema(
  {
    shopId: id,
    runId: id,
    level: { type: String, enum: ["shop", "branch", "category", "product"], required: true },
    key: { type: String, required: true },
    group: { type: String, default: "" },
    state: { type: String, required: true },
    source: { type: String, required: true },
    ranges: { type: [{ _id: false, guess: Number, low: Number, high: Number }], default: [] },
    sold: { type: [Number], default: [] },
    days: { type: Number, default: 0 },
    missing: { type: [String], default: [] },
    weekly: { type: [Number], default: [] },
    cells: { type: [{ _id: false, v: String, b: String, r: Number, n: Number, a: Number }], default: [] },
    facts: { type: [{ _id: false, b: String, last: String, first: String, s28: Number, s91: Number, s365: Number, ly: Number, disc: Number }], default: [] },
  },
  { versionKey: false },
);
forecastSchema.index({ runId: 1, level: 1, key: 1 }, { unique: true });
forecastSchema.index({ shopId: 1, runId: 1 });

export const ALERT_TYPES = ["shortage", "reorder", "excess", "dead", "rise", "fall", "returns", "size_gap", "imbalance"] as const;
export type AlertType = (typeof ALERT_TYPES)[number];
export type AlertStatus = "open" | "acknowledged" | "dismissed" | "resolved" | "cleared";
export type IntelAlertDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  /** type|product|branch: the same point is never raised twice. */
  key: string;
  type: AlertType;
  productId: Types.ObjectId | null;
  branchId: Types.ObjectId | null;
  severity: "high" | "medium" | "low";
  title: string;
  why: string;
  action: string;
  /** The days it speaks of. */
  period: string;
  /** forecast: rests on the forecast. rule: on fixed limits. count: on past records alone. */
  basis: "forecast" | "rule" | "count";
  method: string;
  /** open: new. acknowledged: seen. dismissed: not wanted. resolved: dealt with. cleared: no longer true, by itself. */
  status: AlertStatus;
  statusBy: string;
  statusAt: Date | null;
  dataAsOf: Date;
  firstSeen: Date;
  lastSeen: Date;
};
const alertSchema = new Schema(
  {
    shopId: id,
    key: { type: String, required: true },
    type: { type: String, enum: ALERT_TYPES, required: true },
    productId: { type: Schema.Types.ObjectId, default: null },
    branchId: { type: Schema.Types.ObjectId, default: null },
    severity: { type: String, enum: ["high", "medium", "low"], required: true },
    title: { type: String, required: true },
    why: { type: String, default: "" },
    action: { type: String, default: "" },
    period: { type: String, default: "" },
    basis: { type: String, enum: ["forecast", "rule", "count"], required: true },
    method: { type: String, default: "" },
    status: { type: String, enum: ["open", "acknowledged", "dismissed", "resolved", "cleared"], default: "open" },
    statusBy: { type: String, default: "" },
    statusAt: { type: Date, default: null },
    dataAsOf: { type: Date, required: true },
    firstSeen: { type: Date, required: true },
    lastSeen: { type: Date, required: true },
  },
  { versionKey: false },
);
alertSchema.index({ shopId: 1, key: 1 }, { unique: true });
alertSchema.index({ shopId: 1, status: 1, severity: 1, lastSeen: -1 });
alertSchema.index({ lastSeen: 1 }, { expireAfterSeconds: 180 * day });

export type VisualEmbeddingDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  productId: Types.ObjectId;
  /** The picture: a new upload is a new asset, so a replaced picture never keeps old numbers. */
  assetId: Types.ObjectId;
  model: string;
  status: "ready" | "failed";
  /** 768 signed bytes (src/lib/visual/model.ts). */
  vector: Buffer | null;
  reason: string;
  tries: number;
  updatedAt: Date;
};
const embeddingSchema = new Schema(
  {
    shopId: id,
    productId: id,
    assetId: id,
    model: { type: String, required: true },
    status: { type: String, enum: ["ready", "failed"], required: true },
    vector: { type: Buffer, default: null },
    reason: { type: String, default: "" },
    tries: { type: Number, default: 1 },
  },
  { timestamps: { createdAt: false, updatedAt: true }, versionKey: false },
);
embeddingSchema.index({ shopId: 1, assetId: 1, model: 1 }, { unique: true });
embeddingSchema.index({ shopId: 1, model: 1, status: 1, updatedAt: -1 });
embeddingSchema.index({ shopId: 1, productId: 1 });

const model = <T,>(name: string, schema: Schema) => (mongoose.models[name] as Model<T> | undefined) ?? (mongoose.model(name, schema) as unknown as Model<T>);
export const IntelRun = model<IntelRunDoc>("IntelRun", runSchema);
export const IntelForecast = model<IntelForecastDoc>("IntelForecast", forecastSchema);
export const IntelAlert = model<IntelAlertDoc>("IntelAlert", alertSchema);
export const VisualEmbedding = model<VisualEmbeddingDoc>("VisualEmbedding", embeddingSchema);
