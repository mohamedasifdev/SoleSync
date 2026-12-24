import { z } from "zod";

/**
 * Validation shared by the forms (instant feedback) and the server actions
 * (the authority). Server actions always re-validate.
 */

export const PASSWORD_RULES = [
  { id: "length", label: "At least 8 characters", test: (v: string) => v.length >= 8 },
  { id: "letter", label: "A letter", test: (v: string) => /[A-Za-z]/.test(v) },
  { id: "number", label: "A number", test: (v: string) => /\d/.test(v) },
] as const;

const email = z
  .string({ error: "Enter your email address" })
  .trim()
  .toLowerCase()
  .min(1, "Enter your email address")
  .max(254, "Email address is too long")
  .pipe(z.email("Enter a valid email address"));

// bcrypt only reads the first 72 bytes, so longer input is rejected outright.
const newPassword = z
  .string({ error: "Enter a password" })
  .min(8, "Use at least 8 characters")
  .refine((v) => new TextEncoder().encode(v).length <= 72, "Use at most 72 characters")
  .refine((v) => /[A-Za-z]/.test(v), "Include at least one letter")
  .refine((v) => /\d/.test(v), "Include at least one number");

const existingPassword = z
  .string({ error: "Enter your password" })
  .min(1, "Enter your password")
  .max(200, "Password is too long");

const checkbox = z
  .union([z.literal("on"), z.literal("true"), z.literal("false"), z.boolean()])
  .optional()
  .transform((v) => v === "on" || v === "true" || v === true);

export const signUpSchema = z
  .object({
    name: z
      .string({ error: "Enter your full name" })
      .trim()
      .min(2, "Enter your full name")
      .max(80, "Name is too long"),
    email,
    password: newPassword,
    confirmPassword: z.string({ error: "Confirm your password" }).min(1, "Confirm your password"),
    terms: checkbox.refine((v) => v, "Accept the Terms and Privacy Policy to continue"),
  })
  .refine((d) => d.password === d.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match",
  });

export const loginSchema = z.object({
  email,
  password: existingPassword,
  remember: checkbox,
});

export const emailOnlySchema = z.object({ email });

export const resetPasswordSchema = z
  .object({
    token: z.string().min(20, "This reset link is invalid").max(200),
    password: newPassword,
    confirmPassword: z.string({ error: "Confirm your password" }).min(1, "Confirm your password"),
  })
  .refine((d) => d.password === d.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match",
  });

export const tokenSchema = z.object({ token: z.string().min(20).max(200) });

export const linkAccountSchema = z.object({
  token: z.string().min(20).max(200),
  password: existingPassword,
});

export type FieldErrors = Partial<Record<string, string>>;

/** First message per field, in a shape the forms can render directly. */
export function fieldErrors(error: z.ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    out[key] ??= issue.message;
  }
  return out;
}
