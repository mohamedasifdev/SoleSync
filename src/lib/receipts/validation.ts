import { z } from "zod";
import { objectIdString } from "@/lib/inventory/validation";
import { LINK_DAYS, LOGO_SIZES, RECEIPT_ACTIONS, RECEIPT_FORMATS, RECEIPT_TEXT_LIMITS as MAX } from "./settings";

const values = <T extends string>(list: readonly { value: T }[]) => list.map((o) => o.value) as [T, ...T[]];
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    // Control characters cannot be printed; line breaks and tabs can.
    .transform((v) => v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ""));

export const receiptSettingsSchema = z.object({
  format: z.enum(values(RECEIPT_FORMATS)),
  language: z.enum(["en", "ta"]),
  action: z.enum(values(RECEIPT_ACTIONS)),
  showLogo: z.boolean(),
  logoSize: z.enum(values(LOGO_SIZES)),
  showContact: z.boolean(),
  showCashier: z.boolean(),
  showCustomer: z.boolean(),
  showArticle: z.boolean(),
  showSku: z.boolean(),
  showSize: z.boolean(),
  showColour: z.boolean(),
  showQr: z.boolean(),
  linkDays: z.coerce.number().refine((n) => LINK_DAYS.some((d) => Number(d.value) === n), "Choose how long links work."),
  thanks: text(MAX.thanks),
  footer: text(MAX.footer),
  policy: text(MAX.policy),
});

export const receiptRef = z.object({ kind: z.enum(["sale", "return"]), id: objectIdString });
export const receiptEventSchema = receiptRef.extend({
  event: z.enum(["print_opened", "whatsapp_opened", "file_shared"]),
  format: z.enum(values(RECEIPT_FORMATS)).optional(),
  mobile: z.string().max(20).optional(),
});
export const receiptEmailSchema = receiptRef.extend({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email("Enter a valid email address.")),
  format: z.enum(values(RECEIPT_FORMATS)),
  language: z.enum(["en", "ta"]),
  requestKey: z.string().regex(/^[\w-]{16,64}$/),
});
