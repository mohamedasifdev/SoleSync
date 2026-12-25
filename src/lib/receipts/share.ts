/** Helpers for handing a receipt over. Pure, safe on the client. */

/**
 * A WhatsApp number in international digits, or null. Ten digits starting 6 to
 * 9 are taken as Indian; any other country must be written with + and its code.
 */
export function whatsappNumber(input: string): string | null {
  const text = input.trim();
  if (/[^\d\s()+.-]/.test(text)) return null;
  const digits = text.replace(/\D/g, "").replace(/^00/, "");
  const indian = /^(?:0|91)?([6-9]\d{9})$/.exec(digits);
  if (indian && (!text.startsWith("+") || digits.startsWith("91"))) return `91${indian[1]}`;
  if (text.startsWith("+") && !digits.startsWith("91") && /^[1-9]\d{7,14}$/.test(digits)) return digits;
  return null;
}

/** "Click to Chat": opens WhatsApp with the message typed in. The person still has to press send. */
export const whatsappUrl = (number: string | null, message: string) => `https://wa.me/${number ?? ""}?text=${encodeURIComponent(message)}`;

export function receiptMessage(r: { shopName: string; number: string; total: string; kind: "sale" | "return"; url: string | null }) {
  return [
    r.kind === "sale" ? `Thank you for shopping with ${r.shopName}!` : `Your return receipt from ${r.shopName}`,
    [`${r.kind === "sale" ? "Invoice" : "Receipt"}: ${r.number}`, `${r.kind === "sale" ? "Total" : "Total returned"}: ${r.total}`].join("\n"),
    ...(r.url ? [`View and download your ${r.kind === "sale" ? "bill" : "receipt"}:\n${r.url}`] : []),
    ...(r.kind === "sale" ? ["Thank you for visiting us."] : []),
    "Powered by SoleSync",
  ].join("\n\n");
}

/** "SoleSync-B3-Shopping-INV-2627-00001.pdf": letters, digits and hyphens only, so it is safe on every system and in a header. */
export function receiptFileName(shopName: string, number: string) {
  const clean = (s: string) => s.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `${["SoleSync", clean(shopName).slice(0, 40).replace(/-+$/, ""), clean(number)].filter(Boolean).join("-")}.pdf`;
}

/** "919876543210" -> "••••••3210", for the delivery history. */
export const maskMobile = (digits: string) => `••••••${digits.slice(-4)}`;
