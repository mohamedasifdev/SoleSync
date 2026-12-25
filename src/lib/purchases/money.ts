import type { SupplyType, TaxMode } from "./constants";

/**
 * Purchase arithmetic, in integer paise throughout. The same function prices
 * the live preview in the browser and the saved document on the server (the
 * server's result is the one that is kept).
 *
 * Order of calculation:
 * 1. line gross = quantity × unit cost;
 * 2. line discount = gross × percent (kept in basis points);
 * 3. the invoice discount is shared over the lines in proportion to what is
 *    left, so each GST rate is discounted fairly and the shares add up exactly;
 * 4. GST per line, from its own rate: added on top (exclusive) or taken out of
 *    the amount (inclusive); split half CGST and half SGST within a state;
 * 5. freight and other charges, taxed at their own rate in the same way;
 * 6. optional round-off of the total to the nearest rupee.
 */

export type PricedLineInput = { quantity: number; unitCostPaise: number; discountBp: number; gstRate: number };

export type PricingInput = {
  lines: PricedLineInput[];
  taxMode: TaxMode;
  supplyType: SupplyType;
  invoiceDiscountPaise: number;
  chargesPaise: number;
  chargesGstRate: number;
  roundOff: boolean;
};

export type PricedLine = {
  grossPaise: number;
  discountPaise: number;
  invoiceDiscountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
};

export type Totals = {
  quantity: number;
  grossPaise: number;
  discountPaise: number;
  invoiceDiscountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  /** Freight and other charges before their GST. */
  chargesPaise: number;
  roundOffPaise: number;
  totalPaise: number;
};

/** Splits `amount` in proportion to `weights`, exactly (largest remainders get the odd paise). */
export function apportion(amount: number, weights: number[]) {
  const total = weights.reduce((s, w) => s + w, 0);
  if (total <= 0 || amount <= 0) return weights.map(() => 0);
  // BigInt: amount × weight can exceed the exact range of a number.
  const A = BigInt(amount);
  const T = BigInt(total);
  const shares = weights.map((w) => Number((A * BigInt(w)) / T));
  const rest = weights.map((w, i) => ({ i, r: Number((A * BigInt(w)) % T) })).sort((a, b) => b.r - a.r || a.i - b.i);
  let left = amount - shares.reduce((s, v) => s + v, 0);
  for (const { i } of rest) {
    if (left <= 0) break;
    shares[i] += 1;
    left -= 1;
  }
  return shares;
}

export function splitTax(amount: number, rate: number, mode: TaxMode, supply: SupplyType) {
  let taxable = amount;
  let gst = 0;
  if (supply !== "none" && rate > 0) {
    if (mode === "inclusive") {
      taxable = Math.round((amount * 100) / (100 + rate));
      gst = amount - taxable;
    } else gst = Math.round((amount * rate) / 100);
  }
  const igst = supply === "inter" ? gst : 0;
  const cgst = supply === "intra" ? Math.floor(gst / 2) : 0;
  const sgst = supply === "intra" ? gst - cgst : 0;
  return { taxable, cgst, sgst, igst, total: taxable + gst };
}

export function lineNet(l: PricedLineInput) {
  const gross = l.quantity * l.unitCostPaise;
  return gross - Math.round((gross * l.discountBp) / 10_000);
}

export function priceDocument(input: PricingInput): { lines: PricedLine[]; totals: Totals } {
  const nets = input.lines.map(lineNet);
  const netTotal = nets.reduce((s, n) => s + n, 0);
  const shares = apportion(Math.min(input.invoiceDiscountPaise, netTotal), nets);
  const lines = input.lines.map((l, i) => {
    const gross = l.quantity * l.unitCostPaise;
    const t = splitTax(nets[i] - shares[i], l.gstRate, input.taxMode, input.supplyType);
    return {
      grossPaise: gross,
      discountPaise: gross - nets[i],
      invoiceDiscountPaise: shares[i],
      taxablePaise: t.taxable,
      cgstPaise: t.cgst,
      sgstPaise: t.sgst,
      igstPaise: t.igst,
      totalPaise: t.total,
    };
  });
  const charges = splitTax(input.chargesPaise, input.chargesGstRate, input.taxMode, input.supplyType);
  const sum = (k: keyof PricedLine) => lines.reduce((s, l) => s + l[k], 0);
  const beforeRound = sum("totalPaise") + charges.total;
  const total = input.roundOff ? Math.round(beforeRound / 100) * 100 : beforeRound;
  return {
    lines,
    totals: {
      quantity: input.lines.reduce((s, l) => s + l.quantity, 0),
      grossPaise: sum("grossPaise"),
      discountPaise: sum("discountPaise"),
      invoiceDiscountPaise: sum("invoiceDiscountPaise"),
      taxablePaise: sum("taxablePaise"),
      cgstPaise: sum("cgstPaise") + charges.cgst,
      sgstPaise: sum("sgstPaise") + charges.sgst,
      igstPaise: sum("igstPaise") + charges.igst,
      chargesPaise: charges.taxable,
      roundOffPaise: total - beforeRound,
      totalPaise: total,
    },
  };
}

/**
 * The value of returning `quantity` of an invoiced line when `already` of it
 * were returned before. Returning a line in parts adds up to its exact total.
 */
export function returnValue(lineTotalPaise: number, billedQty: number, already: number, quantity: number) {
  if (billedQty <= 0) return 0;
  const upTo = (n: number) => Math.round((lineTotalPaise * n) / billedQty);
  return upTo(already + quantity) - upTo(already);
}

/** Percent typed by a person ("2.5") to basis points; null if it is not 0–100. */
export function percentToBp(input: string | number | null | undefined) {
  const text = String(input ?? "").replace(/[%\s]/g, "");
  if (!text) return 0;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return null;
  const bp = Math.round(Number(text) * 100);
  return bp <= 10_000 ? bp : null;
}
