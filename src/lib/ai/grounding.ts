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

/** Written after a profit below zero in what the model reads. */
export const A_LOSS = "(a loss)";
const LOSSES = /[-−]₹(\d+(?:,\d+)*(?:\.\d+)?) \(a loss\)/gu;
const SAYS_LOSS = /[-−]\s*(?:₹|rs\.?)|\bloss\b|\bminus\b|negative|below zero|nashtam|nastam|nattam|நஷ்ட|நட்ட|இழப்ப|மைனஸ்/iu;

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

/** An earlier answer without its amounts, so that they are looked up again and never repeated from memory. */
export const withoutFigures = (text: string) => text.replace(/[-−]?\s?₹\s?[-−]?\d+(?:,\d+)*(?:\.\d+)?/gu, "[figure]").replace(/\d+(?:,\d+)*(?:\.\d+)?(?=\*{0,2}\s*(?:%|pairs?\b|bills?\b|ஜோடி|பில்))/giu, "[figure]");

/** The words around a figure, up to the next comma, bracket or end of sentence. */
function clauseAround(text: string, at: number) {
  const cut = /[,;()\n](?!\d)|\.\s|\band\b/giu;
  let [from, to] = [0, text.length];
  for (const m of text.matchAll(cut)) {
    if (m.index < at) from = m.index + m[0].length;
    else {
      to = m.index + (m[0] === "(" ? 12 : 0);
      break;
    }
  }
  return text.slice(from, to);
}

/** The amounts in `answer` that none of the `sources` contains, as they are written. */
export function unmatchedFigures(answer: string, sources: readonly string[]): string[] {
  const known = sources.flatMap(numbersIn);
  // Losses, unless the same amount also stands in the records as something else.
  const losses = new Set(sources.flatMap((s) => [...s.matchAll(LOSSES)].map((m) => plain(m[1]))));
  const others = new Set(sources.flatMap((s) => numbersIn(s.replace(LOSSES, ""))));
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
    // "₹200 profit" for a loss of ₹200 is as wrong as an invented figure.
    if (money && losses.has(value) && !others.has(value) && !SAYS_LOSS.test(clauseAround(answer, m.index))) {
      out.add(`₹${m[0]} (a loss in the records)`);
      continue;
    }
    if (value === 0 || known.some((k) => (slack ? Math.abs(k - value) < slack : k === value))) continue;
    out.add(money ? `₹${m[0]}${unit ? after.match(unit[0])![0] : ""}` : share ? `${m[0]}%` : `${m[0]}${after.match(COUNT_AFTER)![0]}`);
  }
  return [...out].slice(0, 10);
}
