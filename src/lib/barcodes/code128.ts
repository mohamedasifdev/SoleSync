/**
 * Code 128 encoder (ISO/IEC 15417). Pure, no dependencies.
 *
 * Digits are packed two to a symbol (set C) where that makes the bars shorter;
 * everything else uses set B. `modules` alternates bar and space widths,
 * starting with a bar, in units of the narrowest bar.
 */
const PATTERNS =
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112".split(
    " ",
  );
const START_B = 104;
const START_C = 105;
const TO_C = 99;
const TO_B = 100;
const STOP = 106;

export type Bars = { /** Alternating bar and space widths, bar first. */ modules: number[]; /** Total width in modules, without quiet zones. */ width: number };

/** Quiet zone each side, in modules (the standard asks for ten). */
export const QUIET = 10;

export function code128Values(text: string): number[] {
  if (!/^[\x20-\x7e]{1,80}$/.test(text)) throw new Error("Code 128 (set B) holds plain ASCII text only.");
  const digitsAt = (i: number) => /^\d*/.exec(text.slice(i))![0].length;
  const values: number[] = [];
  let i = 0;
  const first = digitsAt(0);
  let set: "B" | "C" = first >= 4 || (first === text.length && first === 2) ? "C" : "B";
  values.push(set === "C" ? START_C : START_B);
  while (i < text.length) {
    const run = digitsAt(i);
    if (set === "C") {
      if (run >= 2) {
        values.push(Number(text.slice(i, i + 2)));
        i += 2;
        continue;
      }
      values.push(TO_B);
      set = "B";
      continue;
    }
    // Worth switching for six digits inside, or four at the end; an odd run keeps its first digit in B.
    const atEnd = i + run === text.length;
    if (run >= 6 || (atEnd && run >= 4)) {
      if (run % 2) {
        values.push(text.charCodeAt(i) - 32);
        i += 1;
      }
      values.push(TO_C);
      set = "C";
      continue;
    }
    values.push(text.charCodeAt(i) - 32);
    i += 1;
  }
  const check = values.reduce((sum, v, n) => sum + v * Math.max(1, n), 0) % 103;
  return [...values, check, STOP];
}

export function code128(text: string): Bars {
  const modules = code128Values(text).flatMap((v) => [...PATTERNS[v]].map(Number));
  return { modules, width: modules.reduce((a, b) => a + b, 0) };
}

/** Bars as one SVG path, one unit per module and `height` units tall. */
export function barsPath(bars: Bars, height: number) {
  let x = 0;
  let d = "";
  bars.modules.forEach((w, i) => {
    if (i % 2 === 0) d += `M${x} 0h${w}v${height}h${-w}z`;
    x += w;
  });
  return d;
}
