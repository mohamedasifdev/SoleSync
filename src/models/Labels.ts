import "server-only";
import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

/** A label design the shop saved. `design` and `sheet` are checked by labelDesignSchema / labelSheetSchema. */
const templateSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    name: { type: String, required: true },
    nameKey: { type: String, required: true },
    design: { type: Schema.Types.Mixed, required: true },
    sheet: { type: Schema.Types.Mixed, required: true },
    isDefault: { type: Boolean, default: false },
    updatedByName: { type: String, default: "" },
  },
  { timestamps: true },
);
templateSchema.index({ shopId: 1, nameKey: 1 }, { unique: true });

export type LabelTemplateDoc = InferSchemaType<typeof templateSchema> & { _id: mongoose.Types.ObjectId };
export const LabelTemplate: Model<LabelTemplateDoc> = (mongoose.models.LabelTemplate as Model<LabelTemplateDoc> | undefined) ?? mongoose.model<LabelTemplateDoc>("LabelTemplate", templateSchema);

/**
 * One label job: what was asked for, with the texts as they were then, so the
 * file it makes is always the same. Making labels never changes stock.
 */
const printSchema = new Schema(
  {
    shopId: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    requestKey: { type: String, required: true },
    branchId: { type: Schema.Types.ObjectId, ref: "Branch", default: null },
    branchName: { type: String, default: "" },
    source: { kind: { type: String, enum: ["selection", "product", "receipt", "stock"], default: "selection" }, id: { type: String, default: "" }, label: { type: String, default: "" } },
    templateName: { type: String, default: "" },
    design: { type: Schema.Types.Mixed, required: true },
    sheet: { type: Schema.Types.Mixed, required: true },
    shop: { name: { type: String, default: "" }, logoUrl: { type: String, default: null } },
    /** [{ variantId, copies, data }] */
    lines: { type: [Schema.Types.Mixed], default: [] } as never,
    labels: { type: Number, required: true },
    pages: { type: Number, required: true },
    /** Times the file was opened. Whether paper came out is known only at the printer. */
    printedCount: { type: Number, default: 0 },
    pdfCount: { type: Number, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    createdByName: { type: String, default: "" },
  },
  { timestamps: true },
);
printSchema.index({ shopId: 1, requestKey: 1 }, { unique: true });
printSchema.index({ shopId: 1, createdAt: -1 });

export type LabelPrintDoc = Omit<InferSchemaType<typeof printSchema>, "lines"> & { _id: mongoose.Types.ObjectId; lines: { variantId: string; copies: number; data: unknown }[] };
export const LabelPrint: Model<LabelPrintDoc> = (mongoose.models.LabelPrint as Model<LabelPrintDoc> | undefined) ?? mongoose.model<LabelPrintDoc>("LabelPrint", printSchema as never);
