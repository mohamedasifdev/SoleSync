import "server-only";
import mongoose, { Schema, type Model, type Types } from "mongoose";

/**
 * A report someone set up and named: which report, and its filters. Never the
 * figures. Opening one runs the report again with the permissions the member
 * has at that moment.
 */
export type SavedReportDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  userId: Types.ObjectId;
  name: string;
  report: string;
  filters: Record<string, string>;
  createdAt: Date;
  updatedAt: Date;
};

const schema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, required: true },
    userId: { type: Schema.Types.ObjectId, required: true },
    name: { type: String, required: true, maxlength: 60 },
    report: { type: String, required: true },
    filters: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true, minimize: false },
);
schema.index({ shopId: 1, userId: 1, updatedAt: -1 });

export const SavedReport: Model<SavedReportDoc> = (mongoose.models.SavedReport as Model<SavedReportDoc> | undefined) ?? (mongoose.model("SavedReport", schema) as unknown as Model<SavedReportDoc>);
