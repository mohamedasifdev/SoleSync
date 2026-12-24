/** Fixed option lists for shop onboarding. Shared by forms and server validation. */

export const BUSINESS_TYPES = [
  { value: "retail", label: "Retail", hint: "Selling to walk-in customers" },
  { value: "wholesale", label: "Wholesale", hint: "Selling in bulk to other shops" },
  { value: "both", label: "Both", hint: "Retail counter and wholesale orders" },
] as const;

export const GST_STATUSES = [
  { value: "registered", label: "Registered (regular)" },
  { value: "composition", label: "Composition scheme" },
  { value: "unregistered", label: "Not registered" },
] as const;

export const LANGUAGES = [
  { value: "en", label: "English" },
  { value: "ta", label: "தமிழ் (Tamil)" },
] as const;

export const CURRENCIES = [{ value: "INR", label: "Indian rupee (₹ INR)" }] as const;

export const TIMEZONES = [
  { value: "Asia/Kolkata", label: "India (Asia/Kolkata, UTC+5:30)" },
  { value: "Asia/Colombo", label: "Sri Lanka (Asia/Colombo, UTC+5:30)" },
  { value: "Asia/Dubai", label: "UAE (Asia/Dubai, UTC+4)" },
  { value: "Asia/Singapore", label: "Singapore (Asia/Singapore, UTC+8)" },
] as const;

export const BRANCH_MODES = [
  { value: "single", label: "Single branch", hint: "One shop location" },
  { value: "multi", label: "Multiple branches", hint: "More branches can be added later" },
] as const;

export const COUNTRIES = [{ value: "India", label: "India" }] as const;

export const INDIAN_STATES = [
  "Andaman and Nicobar Islands", "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chandigarh",
  "Chhattisgarh", "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Goa", "Gujarat", "Haryana",
  "Himachal Pradesh", "Jammu and Kashmir", "Jharkhand", "Karnataka", "Kerala", "Ladakh", "Lakshadweep",
  "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Puducherry",
  "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand",
  "West Bengal",
] as const;

/** Logo upload limits, enforced on the server (and mirrored in the form for quick feedback). */
export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const LOGO_ACCEPT = ["image/png", "image/jpeg", "image/webp"] as const;

export const ONBOARDING_STEPS = [
  { id: 1, key: "business", title: "Business information", short: "Business" },
  { id: 2, key: "address", title: "Shop address", short: "Address" },
  { id: 3, key: "branding", title: "Shop branding", short: "Branding" },
  { id: 4, key: "preferences", title: "Business preferences", short: "Preferences" },
  { id: 5, key: "review", title: "Review and complete", short: "Review" },
] as const;

export type StepId = (typeof ONBOARDING_STEPS)[number]["id"];
