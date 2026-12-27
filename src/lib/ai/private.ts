/**
 * What is taken out of a question before it is stored or sent to the AI
 * service: ways to reach a person and numbers that identify one. No lookup
 * needs them. Barcodes, article numbers and prices have to pass unchanged.
 */
const MASKS: [RegExp, string][] = [
  [/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu, "[email address]"],
  [/(?<![\p{L}\p{N}])[\p{L}\p{N}._-]{2,}@[a-z]{2,}(?![\p{L}\p{N}.])/giu, "[UPI ID]"],
  [/(?<![A-Z0-9])\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z](?![A-Z0-9])/gi, "[GSTIN]"],
  [/(?<![A-Z0-9])[A-Z]{5}\d{4}[A-Z](?![A-Z0-9])/g, "[PAN]"],
  [/(?<![A-Z0-9])[A-Z]{4}0[A-Z0-9]{6}(?![A-Z0-9])/g, "[IFSC]"],
  [/(?<!\d)\d{4}([ -])\d{4}\1\d{4}\1\d{4}(?!\d)/g, "[card number]"],
  [/(?<!\d)[2-9]\d{3}([ -])\d{4}\1\d{4}(?!\d)/g, "[Aadhaar number]"],
  [/(?<![\d.,])(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, "[mobile number]"],
];
export const withoutContacts = (text: string) => MASKS.reduce((t, [rx, word]) => t.replace(rx, word), text);

/** Puts "[customer]" in place of these names, whole words only. */
export function withoutNames(text: string, names: readonly string[]) {
  let out = text;
  for (const n of [...names].sort((a, b) => b.length - a.length)) out = out.replace(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${n.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{M}\\p{N}])`, "giu"), "[customer]");
  return out;
}
