import { numberInEnglish, numberInTamil } from "./numbers";
import { inTamilScript, romanizedWords } from "./romanized";

/**
 * Turns a written answer into what is said aloud. The words on the screen stay
 * as they are. Amounts are only written out, never rounded or worked out. No
 * AI service is asked for this. Pure.
 */

export type SpokenLanguage = "en" | "ta";
export type SpokenText = { language: SpokenLanguage; /** Tamil words in it are in English letters. */ romanized: boolean };

export function languageOfAnswer(text: string): SpokenText {
  const tamil = (text.match(/[\u0B80-\u0BFF]+/g) ?? []).length;
  if (tamil >= 2 || (tamil && !/[a-z]{2}/i.test(text))) return { language: "ta", romanized: false };
  return romanizedWords(text) >= 2 ? { language: "ta", romanized: true } : { language: "en", romanized: false };
}

const MONTHS = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  ta: ["ஜனவரி", "பிப்ரவரி", "மார்ச்", "ஏப்ரல்", "மே", "ஜூன்", "ஜூலை", "ஆகஸ்ட்", "செப்டம்பர்", "அக்டோபர்", "நவம்பர்", "டிசம்பர்"],
};
const WORDS = {
  en: { minus: "minus", percent: "percent", point: "point", to: "to", rupee: (one: boolean) => (one ? "rupee" : "rupees"), paise: "paise", and: "and" },
  ta: { minus: "மைனஸ்", percent: "சதவீதம்", point: "புள்ளி", to: "முதல்", rupee: () => "ரூபாய்", paise: "பைசா", and: "" },
};

const NUMBER = String.raw`\d+(?:,\d+)*(?:\.\d+)?`;
const whole = (digits: string, l: SpokenLanguage) => {
  const n = Number(digits);
  if (!Number.isSafeInteger(n)) return digits;
  return l === "ta" ? numberInTamil(n) : numberInEnglish(n);
};
/** Digits after the point are said one by one: 8.05 is "eight point zero five". */
function spoken(number: string, l: SpokenLanguage) {
  const [a, b] = number.replace(/,/g, "").split(".");
  return whole(a, l) + (b ? ` ${WORDS[l].point} ${[...b].map((d) => whole(d, l)).join(" ")}` : "");
}
function money(sign: string, number: string, unit: string, l: SpokenLanguage) {
  const w = WORDS[l];
  const [a, b] = number.replace(/,/g, "").split(".");
  const minus = sign ? `${w.minus} ` : "";
  // "₹1.2 lakh" keeps its point; "₹1.20" is one rupee twenty.
  if (unit) return `${minus}${spoken(number, l)} ${unit} ${w.rupee(false)}`;
  const paise = b ? Number(b.padEnd(2, "0").slice(0, 2)) : 0;
  return `${minus}${whole(a, l)} ${w.rupee(Number(a) === 1)}${paise ? ` ${w.and ? `${w.and} ` : ""}${whole(String(paise), l)} ${w.paise}` : ""}`;
}

export function toSpeech(answer: string, as: SpokenText = languageOfAnswer(answer)): string {
  const l = as.language;
  const w = WORDS[l];
  const day = (d: string, m: number, y?: string) => `${Number(d)} ${MONTHS[l][m]}${y ? ` ${y}` : ""}`;
  let t = answer
    // Marks of the page, not of the sentence.
    .replace(/\*\*/g, "")
    .replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s+/gm, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^[ \t]*\|?[-:| \t]{3,}\|?[ \t]*$\n?/gm, "")
    .replace(/^[ \t]*\|[ \t]*|[ \t]*\|[ \t]*$/gm, "")
    .replace(/[ \t]*\|[ \t]*/g, ", ")
    .replace(/[\p{Extended_Pictographic}\uFE0F]/gu, "")
    .replace(/\[[^\]\n]{1,30}\]/g, "")
    // Dates, before their digits could be taken for numbers.
    .replace(/\b(\d{4})-(\d\d)-(\d\d)\b/g, (all, y: string, m: string, d: string) => (Number(m) >= 1 && Number(m) <= 12 ? day(d, Number(m) - 1, y) : all))
    .replace(/\b(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b\.?(?: (\d{4})\b)?/g, (_, d: string, m: string, y?: string) => day(d, MONTHS.en.findIndex((x) => x.startsWith(m)), y))
    .replace(new RegExp(String.raw`([-−]\s?)?(?:₹|\bRs\.?|\bINR)\s?([-−]\s?)?(${NUMBER})(?:\s?(lakhs?|crores?|லட்சம்|கோடி)(?![\p{L}\p{M}]))?`, "giu"), (_, a: string | undefined, b: string | undefined, n: string, unit = "") => money(a ?? b ?? "", n, unit, l))
    .replace(new RegExp(String.raw`(?<![\p{L}\p{N}])([-−])?(${NUMBER})\s?%`, "gu"), (_, sign: string | undefined, n: string) => `${sign ? `${w.minus} ` : ""}${spoken(n, l)} ${w.percent}`)
    // Counts with commas or a minus sign. Sizes, years and article numbers are read well as they are.
    .replace(/(?<![\p{L}\p{N}.,-])([-−]?)(\d{1,3}(?:,\d{2,3})+)(?![\p{N}])/gu, (_, sign: string, n: string) => `${sign ? `${w.minus} ` : ""}${spoken(n, l)}`)
    .replace(/(?<![\p{L}\p{N})\s-])\s*[−](\d+)(?!\d)/gu, (_, n: string) => ` ${w.minus} ${whole(n, l)}`)
    .replace(/\s[–—]\s/g, ", ")
    .replace(/\s*\n+\s*/g, (gap, at: number, all: string) => (/[.!?:,;]\s*$/.test(all.slice(0, at)) ? " " : ". "))
    .replace(/[ \t]+/g, " ")
    .trim();
  if (l === "ta") t = as.romanized ? inTamilScript(t) : t;
  return t;
}

/** Pieces a voice can say in one go. Some browsers break off a long one after about 15 seconds. */
export function sentences(text: string, max = 180): string[] {
  const out: string[] = [];
  for (const s of text.split(/(?<=[.!?।])\s+(?=\S)/u)) {
    let rest = s.trim();
    while (rest.length > max) {
      const cut = Math.max(rest.lastIndexOf(", ", max), rest.lastIndexOf("; ", max));
      const at = cut > 40 ? cut + 1 : rest.lastIndexOf(" ", max) > 0 ? rest.lastIndexOf(" ", max) : max;
      out.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}

const SAY = {
  en: { rest: "The rest is on the screen.", unsure: "Some figures in this answer are not in your records, so I am not reading it out. Please look at the cards on the screen." },
  ta: { rest: "மீதி திரையில் இருக்கிறது.", unsure: "இந்த பதிலில் உள்ள சில தொகைகள் உங்கள் பதிவுகளில் இல்லை. அதனால் நான் வாசிக்கவில்லை. திரையில் உள்ள விவரங்களைப் பாருங்கள்." },
};

/**
 * What is said for a finished answer. An answer with a figure that no record
 * holds is not read out: on the screen it carries a warning, which a listener
 * would miss.
 */
export function speechFor(m: { text: string; unmatched: readonly string[] }, tamilVoice: boolean, max = 320): { pieces: string[]; language: SpokenLanguage; romanized: boolean } {
  let as = languageOfAnswer(m.text);
  // Without a Tamil voice, Tamil in English letters is still followable from an Indian English one.
  if (as.romanized && !tamilVoice) as = { language: "en", romanized: false };
  if (m.unmatched.length) return { ...as, romanized: false, pieces: sentences(SAY[as.language].unsure) };
  const all = sentences(toSpeech(m.text, as));
  const pieces: string[] = [];
  let length = 0;
  for (const p of all) {
    if (pieces.length && length + p.length > max) {
      pieces.push(SAY[as.language].rest);
      break;
    }
    pieces.push(p);
    length += p.length;
  }
  return { ...as, pieces };
}
