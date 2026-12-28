import { z } from "zod";

/** The owner's choices for the assistant. Pure, safe on the client. Off until the owner turns it on, because questions and figures go to an outside AI service. */

export const AI_ROLES = [
  { value: "manager", label: "Branch managers", hint: "Sales, stock and returns of their own branches. No costs, profit, GST or supplier money." },
  { value: "staff", label: "Cashiers and staff", hint: "Stock and prices at their branches, their own sales, and help with SoleSync." },
] as const;
export const AI_LANGUAGES = [
  { value: "auto", label: "Same as the question" },
  { value: "en", label: "English" },
  { value: "ta", label: "Tamil (தமிழ்)" },
  { value: "tanglish", label: "Thunglish (Tamil in English letters)" },
] as const;
export const RETENTION_DAYS = [7, 30, 90, 180, 365] as const;

export type AiSettings = {
  enabled: boolean;
  roles: ("manager" | "staff")[];
  language: (typeof AI_LANGUAGES)[number]["value"];
  /** Conversations are deleted this many days after their last message. */
  retentionDays: number;
  /** Questions one person may ask in a day. */
  dailyPerPerson: number;
  /** Questions the whole shop may ask in a month. */
  monthlyPerShop: number;
  /** Speaking and listening. Off by itself, because the browser sends the sound to its own maker. */
  voice: boolean;
  /** Who may speak with it besides the owner, among those who may use the assistant. */
  voiceRoles: ("manager" | "staff")[];
};
export const DEFAULT_AI: AiSettings = { enabled: false, roles: ["manager", "staff"], language: "auto", retentionDays: 90, dailyPerPerson: 20, monthlyPerShop: 1000, voice: false, voiceRoles: ["manager", "staff"] };

const count = (max: number) => z.coerce.number({ error: "Enter a number." }).int("Use a whole number.").min(1, "Allow at least 1.").max(max, `At most ${max.toLocaleString("en-IN")}.`);
export const aiSettingsSchema = z.object({
  enabled: z.boolean(),
  roles: z.array(z.enum(["manager", "staff"])).transform((r) => [...new Set(r)]),
  language: z.enum(AI_LANGUAGES.map((l) => l.value) as [AiSettings["language"], ...AiSettings["language"][]]),
  retentionDays: z.coerce.number().refine((n) => (RETENTION_DAYS as readonly number[]).includes(n), "Choose one of the options."),
  dailyPerPerson: count(500),
  monthlyPerShop: count(20_000),
  voice: z.boolean(),
  voiceRoles: z.array(z.enum(["manager", "staff"])).transform((r) => [...new Set(r)]),
});

export const aiSettingsOf = (saved: unknown): AiSettings => {
  const r = aiSettingsSchema.safeParse({ ...DEFAULT_AI, ...((saved as object | null) ?? {}) });
  return r.success ? r.data : DEFAULT_AI;
};
