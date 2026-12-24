import "server-only";
import mongoose, { Schema, type Model, type Types } from "mongoose";

/**
 * One CSV import. The file's hash is unique per shop, so importing the same
 * file again (a retry, or a double click) cannot add stock twice: it either
 * finishes the first import or reports that it is already done.
 */
const importBatchSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    fileHash: { type: String, required: true },
    fileName: { type: String, default: "" },
    status: { type: String, enum: ["pending", "completed"], default: "pending" },
    rowCount: { type: Number, default: 0 },
    summary: {
      productsCreated: { type: Number, default: 0 },
      variantsCreated: { type: Number, default: 0 },
      pairsAdded: { type: Number, default: 0 },
      brandsCreated: { type: Number, default: 0 },
      categoriesCreated: { type: Number, default: 0 },
    },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

importBatchSchema.index({ shopId: 1, fileHash: 1 }, { unique: true });

export type ImportBatchDoc = {
  _id: Types.ObjectId;
  shopId: Types.ObjectId;
  fileHash: string;
  fileName: string;
  status: "pending" | "completed";
  rowCount: number;
  summary: { productsCreated: number; variantsCreated: number; pairsAdded: number; brandsCreated: number; categoriesCreated: number };
  createdBy: Types.ObjectId;
  completedAt: Date | null;
  createdAt: Date;
};

export const ImportBatch: Model<ImportBatchDoc> =
  (mongoose.models.ImportBatch as Model<ImportBatchDoc> | undefined) ?? mongoose.model<ImportBatchDoc>("ImportBatch", importBatchSchema);
