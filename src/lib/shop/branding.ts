/** Pure helpers for shop branding, safe on server and client. */

/** Up to two initials from the shop's display name: "Sri Murugan Footwear" -> "SM". */
export function shopInitials(name: string) {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "S";
  const letters = words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[1][0];
  return letters.toLocaleUpperCase("en-IN");
}

/** Default accent when a shop has not picked one: SoleSync forest. */
export const DEFAULT_ACCENT = "#0c3427";

/** Text colour (white or near-black) with the better contrast against a hex background. */
function luminance(hex: string) {
  const n = parseInt(hex.replace("#", ""), 16);
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

const INK = "#0f1f19";

export function readableOn(hex: string) {
  if (!/^#?[0-9a-f]{6}$/i.test(hex)) return "#ffffff";
  const lum = luminance(hex);
  const vsWhite = 1.05 / (lum + 0.05);
  const vsInk = (lum + 0.05) / (luminance(INK) + 0.05);
  return vsWhite >= vsInk ? "#ffffff" : INK;
}

/** "+919876543210" -> "+91 98765 43210" for display. */
export function formatMobile(value: string) {
  const m = /^\+91(\d{5})(\d{5})$/.exec(value);
  return m ? `+91 ${m[1]} ${m[2]}` : value;
}

/** "Madurai, Madurai" reads as a mistake: show the district only when it differs. */
export function cityLine(city: string, district: string) {
  return city && district && city.trim().toLowerCase() !== district.trim().toLowerCase() ? `${city}, ${district}` : city || district;
}
