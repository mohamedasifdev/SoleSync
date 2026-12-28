/**
 * MADE-UP demand with a known truth, for testing the forecasting code only.
 * It is never loaded by the app and says nothing about any real shop.
 */
export function random(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const poisson = (m) => {
    if (m <= 0) return 0;
    const limit = Math.exp(-Math.min(m, 500));
    let k = 0;
    for (let p = next(); p > limit; p *= next()) k++;
    return k;
  };
  return { next, poisson };
}

export const SIZES = ["6", "7", "8", "9", "10"];
const CURVE = [0.1, 0.22, 0.32, 0.24, 0.12];

/**
 * products: [{ id, category, rate: (day) => pairs a day, from, restock }].
 * restock: false leaves sizes unlimited; a number refills every size to it
 * each `every` days, so popular sizes run out in between.
 */
export function madeUp({ days = 400, start = "2026-05-01", products, branches = [["a", 0.7], ["b", 0.3]], colours = ["Black"], seed = 1, restock = null, every = 28, events = [] }) {
  const r = random(seed);
  const truth = new Map();
  const out = products.map((p) => {
    const variants = SIZES.flatMap((size) => colours.map((colour) => ({ id: `${p.id}-${size}-${colour}`, size: `uk|${size}`, colour })));
    const from = p.from ?? 0;
    const cells = branches.flatMap(([branch, share]) =>
      variants.map((v) => {
        const cell = { variant: v.id, branch, sold: [], undone: [], first: from, out: [] };
        const part = share * CURVE[SIZES.indexOf(v.size.slice(3))] * (1 / colours.length);
        let have = restock ?? Infinity;
        let emptySince = null;
        for (let day = from; day < days; day++) {
          if (restock !== null && (day - from) % every === 0) {
            if (emptySince !== null) cell.out.push([emptySince, day]);
            emptySince = null;
            have = restock;
          }
          const asked = r.poisson(p.rate(day) * part);
          const got = Math.min(asked, have);
          if (got) cell.sold.push([day, got, 0]);
          have -= got;
          if (have === 0 && emptySince === null) emptySince = day + 1;
        }
        if (emptySince !== null && emptySince < days) cell.out.push([emptySince, days]);
        return cell;
      }),
    );
    truth.set(p.id, p.rate);
    return { id: p.id, category: p.category ?? "shoes", curve: `${p.category ?? "shoes"}|men|uk`, price: p.price ?? 100000, variants, cells };
  });
  return { days, start, products: out, branches: branches.map(([b]) => b), events, truth };
}
