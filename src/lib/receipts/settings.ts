/** How invoices and receipts look: options, defaults and limits. Pure data, safe on the client. */

export const RECEIPT_FORMATS = [
  { value: "58mm", label: "58 mm", hint: "Small thermal roll" },
  { value: "80mm", label: "80 mm", hint: "Standard thermal roll" },
  { value: "a4", label: "A4", hint: "Full page invoice" },
] as const;
export type ReceiptFormat = (typeof RECEIPT_FORMATS)[number]["value"];
export const isFormat = (v: unknown): v is ReceiptFormat => RECEIPT_FORMATS.some((f) => f.value === v);

export const RECEIPT_LANGUAGES = [
  { value: "en", label: "English" },
  { value: "ta", label: "Tamil (தமிழ்)" },
] as const;
export type ReceiptLanguage = (typeof RECEIPT_LANGUAGES)[number]["value"];
export const isLanguage = (v: unknown): v is ReceiptLanguage => v === "en" || v === "ta";

export const LOGO_SIZES = [
  { value: "small", label: "Small" },
  { value: "medium", label: "Medium" },
  { value: "large", label: "Large" },
] as const;
export type LogoSize = (typeof LOGO_SIZES)[number]["value"];

/** Offered first when a bill is completed. Nothing is ever printed or sent until someone taps it. */
export const RECEIPT_ACTIONS = [
  { value: "none", label: "No preference" },
  { value: "print", label: "Print bill" },
  { value: "whatsapp", label: "Share on WhatsApp" },
  { value: "email", label: "Send by email" },
  { value: "qr", label: "Show QR code" },
  { value: "pdf", label: "Download PDF" },
] as const;
export type ReceiptAction = (typeof RECEIPT_ACTIONS)[number]["value"];

/** How long a customer's link works. Expired links stop opening; printing the bill again makes a new one. */
export const LINK_DAYS = [
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "180", label: "6 months" },
  { value: "365", label: "1 year" },
] as const;

export const RECEIPT_TEXT_LIMITS = { thanks: 120, footer: 300, policy: 1000 } as const;

export type ReceiptSettings = {
  format: ReceiptFormat;
  language: ReceiptLanguage;
  action: ReceiptAction;
  showLogo: boolean;
  logoSize: LogoSize;
  showContact: boolean;
  showCashier: boolean;
  showCustomer: boolean;
  showArticle: boolean;
  showSku: boolean;
  showSize: boolean;
  showColour: boolean;
  showQr: boolean;
  linkDays: number;
  /** Empty: the standard thank-you line in the bill's language. */
  thanks: string;
  footer: string;
  policy: string;
};

export const DEFAULT_RECEIPTS: ReceiptSettings = {
  format: "80mm",
  language: "en",
  action: "none",
  showLogo: true,
  logoSize: "medium",
  showContact: true,
  showCashier: true,
  showCustomer: true,
  showArticle: true,
  showSku: false,
  showSize: true,
  showColour: true,
  showQr: true,
  linkDays: 365,
  thanks: "",
  footer: "",
  policy: "",
};

/** The saved settings over the defaults. Until an owner saves, bills follow the shop's language. */
export function receiptSettings(saved: unknown, shopLanguage?: string): ReceiptSettings {
  return { ...DEFAULT_RECEIPTS, language: isLanguage(shopLanguage) ? shopLanguage : "en", ...((saved as Partial<ReceiptSettings> | null) ?? {}) };
}
