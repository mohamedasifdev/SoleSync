import { z } from "zod";
import { MAX_QUANTITY } from "@/lib/inventory/constants";
import { idempotencyKey, objectIdString } from "@/lib/inventory/validation";

const note = z.string().trim().max(200, "Keep the note under 200 characters.").default("");
const quantity = z.coerce.number().int("Use whole numbers.").min(0, "Use 0 or more.").max(MAX_QUANTITY);

export const newCountSchema = z
  .object({ requestKey: idempotencyKey, branchId: objectIdString, scope: z.enum(["all", "category", "brand"]), scopeId: z.union([objectIdString, z.literal("")]).default(""), note })
  .refine((c) => c.scope === "all" || c.scopeId, { path: ["scopeId"], message: "Choose what to count." });
export type NewCountInput = z.output<typeof newCountSchema>;

/** Scans add pairs; `set` replaces the figure (typed by hand). */
export const countEntriesSchema = z.object({
  id: objectIdString,
  entries: z
    .array(z.discriminatedUnion("how", [z.object({ how: z.literal("add"), eventId: z.string().regex(/^[A-Za-z0-9-]{16,64}$/), variantId: objectIdString, quantity: z.literal(1) }), z.object({ how: z.literal("set"), variantId: objectIdString, quantity })]))
    .min(1)
    .max(100),
});
export type CountEntry = z.output<typeof countEntriesSchema>["entries"][number];

export const submitCountSchema = z.object({ id: objectIdString, uncounted: z.enum(["skip", "zero"]), note });
export const recheckSchema = z.object({ id: objectIdString, variantId: objectIdString, quantity });
export const removeEntrySchema = z.object({ id: objectIdString, variantId: objectIdString });
export const reasonSchema = z.object({ id: objectIdString, reason: z.string().trim().min(3, "Give a reason.").max(200) });
