import { z } from "zod";
import {
  BRANCH_MODES,
  BUSINESS_TYPES,
  COUNTRIES,
  CURRENCIES,
  GST_STATUSES,
  INDIAN_STATES,
  LANGUAGES,
  TIMEZONES,
} from "./constants";

/**
 * Onboarding validation, shared by the wizard (instant feedback) and the
 * server actions (the authority, which always re-validates).
 */

const values = <T extends readonly { value: string }[]>(list: T) =>
  list.map((o) => o.value) as unknown as [T[number]["value"], ...T[number]["value"][]];

const text = (label: string, min: number, max: number) =>
  z
    .string({ error: `Enter ${label}` })
    .trim()
    .min(min, min <= 1 ? `Enter ${label}` : `Enter ${label} (at least ${min} characters)`)
    .max(max, `Keep ${label} under ${max} characters`);

const choice = <T extends readonly { value: string }[]>(list: T, message: string) =>
  z.enum(values(list), { error: message });

/** Indian mobile numbers: 10 digits starting 6–9, with optional +91 / 91 / 0 prefix. Stored as +91XXXXXXXXXX. */
const mobile = z
  .string({ error: "Enter a mobile number" })
  .transform((v) => v.replace(/[\s\-()]/g, ""))
  .pipe(
    z
      .string()
      .min(1, "Enter a mobile number")
      .regex(/^(?:\+91|91|0)?[6-9]\d{9}$/, "Enter a 10-digit Indian mobile number"),
  )
  .transform((v) => `+91${v.slice(-10)}`);

// 2-digit state code, PAN (5 letters, 4 digits, 1 letter), entity number, Z, checksum.
const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export const businessSchema = z
  .object({
    shopName: text("your shop name", 2, 80),
    ownerName: text("the owner's name", 2, 80),
    businessEmail: z
      .string({ error: "Enter a business email" })
      .trim()
      .toLowerCase()
      .min(1, "Enter a business email")
      .max(254, "Email address is too long")
      .pipe(z.email("Enter a valid email address")),
    mobile,
    businessType: choice(BUSINESS_TYPES, "Choose how you sell"),
    gstStatus: choice(GST_STATUSES, "Choose your GST registration status"),
    gstin: z
      .string()
      .trim()
      .toUpperCase()
      .optional()
      .transform((v) => v ?? ""),
  })
  .superRefine((d, ctx) => {
    if (d.gstStatus === "unregistered" && d.gstin) {
      ctx.addIssue({ code: "custom", path: ["gstin"], message: "Leave GSTIN empty when the business is not GST registered" });
    }
    if (d.gstin && !GSTIN_PATTERN.test(d.gstin)) {
      ctx.addIssue({ code: "custom", path: ["gstin"], message: "Enter a valid 15-character GSTIN, for example 33ABCDE1234F1Z5" });
    }
  });

export const addressSchema = z.object({
  street: text("the street address", 5, 200),
  city: text("the city or town", 2, 60),
  district: text("the district", 2, 60),
  state: z.enum(INDIAN_STATES, { error: "Choose a state or union territory" }),
  country: choice(COUNTRIES, "Choose a country"),
  pincode: z
    .string({ error: "Enter a PIN code" })
    .trim()
    .regex(/^[1-9]\d{5}$/, "Enter a 6-digit PIN code"),
});

export const brandingSchema = z.object({
  displayName: text("a display name", 2, 40),
  accentColor: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v.toLowerCase() : ""))
    .refine((v) => v === "" || /^#[0-9a-f]{6}$/.test(v), "Use a colour like #1a8a5c"),
});

export const preferencesSchema = z.object({
  language: choice(LANGUAGES, "Choose a language"),
  currency: choice(CURRENCIES, "Choose a currency"),
  timezone: choice(TIMEZONES, "Choose a time zone"),
  upiId: z
    .string()
    .trim()
    .optional()
    .transform((v) => v ?? "")
    .refine((v) => v === "" || /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$/.test(v), "Enter a UPI ID like shopname@okaxis"),
  branchMode: choice(BRANCH_MODES, "Choose single or multiple branches"),
  mainBranchName: text("the main branch name", 2, 60),
});

export const STEP_SCHEMAS = {
  1: businessSchema,
  2: addressSchema,
  3: brandingSchema,
  4: preferencesSchema,
} as const;

export type BusinessInput = z.input<typeof businessSchema>;
export type Business = z.output<typeof businessSchema>;
export type Address = z.output<typeof addressSchema>;
export type Branding = z.output<typeof brandingSchema>;
export type Preferences = z.output<typeof preferencesSchema>;

export type FieldErrors = Partial<Record<string, string>>;

export function fieldErrors(error: z.ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    out[key] ??= issue.message;
  }
  return out;
}
