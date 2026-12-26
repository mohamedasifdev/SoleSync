import { z } from "zod";
import { INDIAN_STATES } from "@/lib/shop/constants";
import { INVITABLE_ROLES, ROLES } from "./permissions";

const objectId = z.string().regex(/^[a-f0-9]{24}$/, "Invalid id");
const branchList = z.array(objectId).max(50, "Too many branches").transform((ids) => [...new Set(ids)]);

export const inviteSchema = z.object({
  email: z
    .string({ error: "Enter an email address" })
    .trim()
    .toLowerCase()
    .min(1, "Enter an email address")
    .max(254, "Email address is too long")
    .pipe(z.email("Enter a valid email address")),
  role: z.enum(INVITABLE_ROLES, { error: "Choose a role" }),
  branchIds: branchList.refine((ids) => ids.length > 0, "Choose at least one branch"),
});

export const memberUpdateSchema = z
  .object({
    memberId: objectId,
    role: z.enum(ROLES, { error: "Choose a role" }),
    branchIds: branchList,
    /** What this member may do beyond the role; only what permissions.ts allows is kept. */
    extraPermissions: z.array(z.string().max(40)).max(20).optional(),
  })
  .refine((d) => d.role === "owner" || d.branchIds.length > 0, { path: ["branchIds"], message: "Choose at least one branch" });

const text = (label: string, min: number, max: number) =>
  z
    .string({ error: `Enter ${label}` })
    .trim()
    .min(min, `Enter ${label}`)
    .max(max, `Keep ${label} under ${max} characters`);

export const branchSchema = z.object({
  name: text("a branch name", 2, 60),
  phone: z
    .string()
    .optional()
    .transform((v) => (v ?? "").replace(/[\s\-()]/g, ""))
    .refine((v) => v === "" || /^(?:\+91|91|0)?[6-9]\d{9}$/.test(v), "Enter a 10-digit Indian mobile number")
    .transform((v) => (v ? `+91${v.slice(-10)}` : "")),
  street: text("the street address", 5, 200),
  city: text("the city or town", 2, 60),
  district: text("the district", 2, 60),
  state: z.enum(INDIAN_STATES, { error: "Choose a state or union territory" }),
  pincode: z
    .string({ error: "Enter a PIN code" })
    .trim()
    .regex(/^[1-9]\d{5}$/, "Enter a 6-digit PIN code"),
});

export type BranchInput = z.output<typeof branchSchema>;
export { objectId };
