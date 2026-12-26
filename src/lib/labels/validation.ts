import { z } from "zod";
import { idempotencyKey, objectIdString } from "@/lib/inventory/validation";
import { LABEL_LIMITS, labelDesignSchema, labelSheetSchema } from "./design";

export const labelSourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("selection"), ids: z.array(objectIdString).min(1).max(LABEL_LIMITS.items) }),
  z.object({ kind: z.literal("product"), id: objectIdString }),
  z.object({ kind: z.literal("receipt"), id: objectIdString }),
  z.object({ kind: z.literal("stock") }),
]);
export type LabelSource = z.output<typeof labelSourceSchema>;

export const labelJobSchema = z.object({
  requestKey: idempotencyKey,
  branchId: objectIdString.nullable().default(null),
  source: z.object({ kind: z.enum(["selection", "product", "receipt", "stock"]), id: z.union([objectIdString, z.literal("")]).default("") }).refine((s) => s.kind === "selection" || s.kind === "stock" || s.id, "Choose what to print."),
  templateName: z.string().trim().max(60).default(""),
  design: labelDesignSchema,
  sheet: labelSheetSchema,
  /** First free label on the sheet, counted from 1. */
  start: z.coerce.number().int().min(1).max(400).default(1),
  lines: z
    .array(z.object({ variantId: objectIdString, copies: z.coerce.number().int("Use whole numbers.").min(1).max(LABEL_LIMITS.labels) }))
    .min(1, "Choose at least one label.")
    .max(LABEL_LIMITS.items, `Up to ${LABEL_LIMITS.items} different sizes in one job.`),
});
export type LabelJobInput = z.output<typeof labelJobSchema>;

export const templateSchema = z.object({
  id: objectIdString.nullable().default(null),
  name: z.string().trim().min(2, "Give the design a name.").max(60, "Keep the name under 60 characters."),
  design: labelDesignSchema,
  sheet: labelSheetSchema,
  isDefault: z.boolean().default(false),
});
export type TemplateInput = z.output<typeof templateSchema>;
