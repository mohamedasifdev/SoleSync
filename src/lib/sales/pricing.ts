import type { SupplyType, TaxMode } from "@/lib/purchases/constants";
import { apportion, returnValue, splitTax } from "@/lib/purchases/money";

/**
 * Bill arithmetic, in integer paise throughout. The browser uses it for the
 * running total; the server prices the bill again from its own records, and
 * only that result is saved.
 *
 * 1. line gross = quantity x unit price;
 * 2. line discount, a percentage or an amount;
 * 3. the bill discount is shared over the lines in proportion to what is left;
 * 4. GST per line at the line's own rate, included in the price or added;
 * 5. round-off to the rupee, then the payable amount is shared back over the
 *    lines. A line's share (payablePaise) is what the customer paid for it, so
 *    returning every pair refunds exactly the bill, and returning some of them
 *    refunds exactly their part.
 */

export type Discount = { kind: "percent" | "amount"; /** Basis points, or paise. */ value: number };
export const NO_DISCOUNT: Discount = { kind: "percent", value: 0 };

export type SaleLineInput = { quantity: number; unitPricePaise: number; discount: Discount; gstRate: number };
export type SalePricingInput = {
  lines: SaleLineInput[];
  billDiscount: Discount;
  taxMode: TaxMode;
  supplyType: SupplyType;
  roundOff: boolean;
  /**
   * For an exchange: the value of the goods given back. The rounding is then
   * chosen so the difference to pay or refund is a whole number of rupees, and
   * an even swap comes to exactly zero.
   */
  creditPaise?: number;
};

export type SaleAmounts = {
  grossPaise: number;
  discountPaise: number;
  billDiscountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  /** Taxable value plus GST, before round-off. */
  totalPaise: number;
  /** This line's share of what the customer pays. */
  payablePaise: number;
};
export type SaleTotals = Omit<SaleAmounts, "payablePaise" | "totalPaise"> & { quantity: number; roundOffPaise: number; totalPaise: number };

export const discountOf = (gross: number, d: Discount) => Math.min(gross, d.kind === "percent" ? Math.round((gross * d.value) / 10_000) : d.value);

/**
 * GST on one line. Within the state the two halves are always equal, as the law
 * has them at the same rate, so each is worked out once and used twice.
 */
export function saleTax(amount: number, rate: number, mode: TaxMode, supply: SupplyType) {
  if (supply !== "intra") return splitTax(amount, rate, mode, supply);
  const half = Math.round((amount * rate) / (mode === "inclusive" ? 2 * (100 + rate) : 200));
  const taxable = mode === "inclusive" ? amount - 2 * half : amount;
  return { taxable, cgst: half, sgst: half, igst: 0, total: taxable + 2 * half };
}

export function priceSale(input: SalePricingInput): { lines: SaleAmounts[]; totals: SaleTotals } {
  const gross = input.lines.map((l) => l.quantity * l.unitPricePaise);
  const nets = input.lines.map((l, i) => gross[i] - discountOf(gross[i], l.discount));
  const netTotal = nets.reduce((s, n) => s + n, 0);
  const shares = apportion(discountOf(netTotal, input.billDiscount), nets);
  const taxed = input.lines.map((l, i) => saleTax(nets[i] - shares[i], l.gstRate, input.taxMode, input.supplyType));
  const beforeRound = taxed.reduce((s, t) => s + t.total, 0);
  const credit = input.creditPaise ?? 0;
  const rounds = input.roundOff || input.creditPaise !== undefined;
  const total = rounds ? Math.max(0, credit + Math.round((beforeRound - credit) / 100) * 100) : beforeRound;
  const payable = apportion(total, taxed.map((t) => t.total));
  const lines = input.lines.map((_, i) => ({
    grossPaise: gross[i],
    discountPaise: gross[i] - nets[i],
    billDiscountPaise: shares[i],
    taxablePaise: taxed[i].taxable,
    cgstPaise: taxed[i].cgst,
    sgstPaise: taxed[i].sgst,
    igstPaise: taxed[i].igst,
    totalPaise: taxed[i].total,
    payablePaise: payable[i],
  }));
  const sum = (k: keyof SaleAmounts) => lines.reduce((s, l) => s + l[k], 0);
  return {
    lines,
    totals: {
      quantity: input.lines.reduce((s, l) => s + l.quantity, 0),
      grossPaise: sum("grossPaise"),
      discountPaise: sum("discountPaise"),
      billDiscountPaise: sum("billDiscountPaise"),
      taxablePaise: sum("taxablePaise"),
      cgstPaise: sum("cgstPaise"),
      sgstPaise: sum("sgstPaise"),
      igstPaise: sum("igstPaise"),
      roundOffPaise: total - beforeRound,
      totalPaise: total,
    },
  };
}

/**
 * The largest reduction given on any line, in basis points of its normal
 * selling price: a changed price, a line discount and a share of the bill
 * discount all count, so splitting a discount does not get around a limit.
 */
export function effectiveDiscountBp(lines: { listPaise: number; quantity: number; netPaise: number }[]) {
  let most = 0;
  for (const l of lines) {
    const list = l.listPaise * l.quantity;
    // One paisa of rounding is not a discount.
    if (list > 0) most = Math.max(most, Math.ceil((Math.max(0, list - l.netPaise - 1) * 10_000) / list));
  }
  return most;
}

export type ReversedAmounts = { refundPaise: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number };

/** What returning `quantity` pairs of a sold line gives back, after `already` were returned. Parts add up to the exact line. */
export function reverseLine(line: Pick<SaleAmounts, "payablePaise" | "taxablePaise" | "cgstPaise" | "sgstPaise" | "igstPaise"> & { quantity: number }, already: number, quantity: number): ReversedAmounts {
  const part = (n: number) => returnValue(n, line.quantity, already, quantity);
  return { refundPaise: part(line.payablePaise), taxablePaise: part(line.taxablePaise), cgstPaise: part(line.cgstPaise), sgstPaise: part(line.sgstPaise), igstPaise: part(line.igstPaise) };
}

/** Quick cash amounts for a bill: exact, then the notes a customer is likely to hand over. */
export function cashSuggestions(total: number) {
  const up = (step: number) => Math.ceil(total / step) * step;
  return [...new Set([total, up(10_000), up(50_000), up(200_000)])].filter((n) => n > 0).slice(0, 4);
}
