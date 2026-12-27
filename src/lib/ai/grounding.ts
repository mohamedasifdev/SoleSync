/**
 * Compares the amounts in an answer with the records it was given. The model
 * is told never to work out a figure, and this checks that it did not: any
 * rupee amount, percentage or number of pairs or bills that no record holds
 * is reported, and the screen says so. Pure, so tests can cover it.
 */

const UNITS: [RegExp, number][] = [
  [/^\s*(?:lakhs?|lacs?|லட்சம்|latcham|latchum|L\b)/iu, 1e5],
  [/^\s*(?:crores?|கோடி|kodi|Cr\b)/iu, 1e7],
  [/^\s*(?:thousand|ஆயிரம்|aayiram|ayiram|k\b)/iu, 1e3],
];
const NUMBER = /\d+(?:,\d+)*(?:\.\d+)?/gu;
const CURRENCY_BEFORE = /(?:₹|\brs\.?|\binr)\s*[-−]?\s*$/iu;
const CURRENCY_AFTER = /^\s*(?:rupees?|rupai|rubai|rooba|ரூபாய்)/iu;
const PERCENT_AFTER = /^\s*(?:%|percent|per cent|சதவீதம்|sadhaveedham)/iu;
const COUNT_AFTER = /^\s*(?:pairs?|bills?|ஜோடி|பில்)/iu;

const plain = (s: string) => Number(s.replace(/,/g, ""));
const decimals = (s: string) => s.split(".")[1]?.length ?? 0;

/** Every number written in a text, whatever it stands for, with lakhs and crores written out. */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(NUMBER)) {
    const n = plain(m[0]);
    const unit = UNITS.find(([rx]) => rx.test(text.slice(m.index + m[0].length)));
    out.push(n, ...(unit ? [n * unit[1]] : []));
  }
  return out;
}

/** The amounts in `answer` that none of the `sources` contains, as they are written. */
export function unmatchedFigures(answer: string, sources: readonly string[]): string[] {
  const known = sources.flatMap(numbersIn);
  const out = new Set<string>();
  for (const m of answer.matchAll(NUMBER)) {
    const [before, after] = [answer.slice(Math.max(0, m.index - 8), m.index), answer.slice(m.index + m[0].length)];
    const unit = UNITS.find(([rx]) => rx.test(after));
    const rest = unit ? after.replace(unit[0], "") : after;
    const money = CURRENCY_BEFORE.test(before) || CURRENCY_AFTER.test(rest);
    const share = PERCENT_AFTER.test(after);
    if (!money && !share && !COUNT_AFTER.test(after)) continue;
    const scale = unit?.[1] ?? 1;
    const value = plain(m[0]) * scale;
    // "₹1.2 lakh" stands for anything that rounds to it; so does "₹4,256" for 4,256.40.
    const slack = money || share ? scale * 10 ** -decimals(m[0]) : 0;
    if (value === 0 || known.some((k) => (slack ? Math.abs(k - value) < slack : k === value))) continue;
    out.add(money ? `₹${m[0]}${unit ? after.match(unit[0])![0] : ""}` : share ? `${m[0]}%` : `${m[0]}${after.match(COUNT_AFTER)![0]}`);
  }
  return [...out].slice(0, 10);
}
