import { sizeSystemLabel } from "@/lib/inventory/constants";
import type { ReturnView, SaleView } from "@/lib/sales/queries";
import { LABELS, type ReceiptLabels } from "./labels";
import type { ReceiptLanguage, ReceiptSettings } from "./settings";

/**
 * One description of a customer document, from which the print view, the PDF,
 * the customer's page and the live preview are all drawn, so they cannot
 * disagree.
 *
 * Every amount, tax rate and name comes from the saved bill or return, exactly
 * as recorded. Nothing is priced or taxed again here. Settings only decide
 * what is shown, and never hide what a GST document must carry. Costs, notes
 * and staff-only details are not part of the description at all.
 */

export type DocKind = "sale" | "return";
export type DocLine = {
  name: string;
  detail: string;
  hsn: string;
  quantity: number;
  /** null on returns: what was refunded per pair may not divide evenly. */
  unitPaise: number | null;
  discountPaise: number;
  taxablePaise: number;
  rate: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  note: string;
};
export type DocRow = { label: string; value: string };
export type TaxRow = { hsn: string; rate: number; taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number };
export type QrImage = { /** Modules per side, without the quiet zone. */ size: number; /** SVG path on a size x size grid. */ path: string };

export type ReceiptDoc = {
  kind: DocKind;
  lang: ReceiptLanguage;
  labels: ReceiptLabels;
  number: string;
  title: string;
  subtitle: string;
  /** Printed large across the top; set only for a cancelled or provisional bill. */
  banner: string;
  shop: { name: string; branch: string; address: string; contact: string[]; gstin: string; state: string; logoUrl: string | null; logoSize: ReceiptSettings["logoSize"] };
  facts: DocRow[];
  /** Extra particulars that a full page has room for. */
  moreFacts: DocRow[];
  party: { name: string; rows: string[] } | null;
  groups: { heading: string; lines: DocLine[] }[];
  supply: "intra" | "inter" | "none";
  priceIncludesTax: boolean;
  totals: DocRow[];
  grand: DocRow;
  /** Rows after the grand total: an exchange's new bill and difference. */
  settle: DocRow[];
  taxes: TaxRow[];
  payHeading: string;
  payments: DocRow[];
  status: string;
  later: DocRow[];
  statutory: string[];
  thanks: string;
  footer: string;
  policy: string;
  signature: boolean;
  qr: QrImage | null;
};

export type ShopPresentation = { logoUrl: string | null; email: string; timeZone: string };
export type SaleSource = { kind: "sale"; sale: SaleView; returns: Pick<ReturnView, "kind" | "number" | "createdAt" | "totals" | "refunds">[] };
export type ReturnSource = { kind: "return"; ret: ReturnView; /** The bill the goods came from. */ sale: SaleView; replacement: SaleView | null };
export type ReceiptSource = SaleSource | ReturnSource;
export type DocOptions = {
  settings: ReceiptSettings;
  shop: ShopPresentation;
  lang?: ReceiptLanguage;
  /** "public": opened with a link by anyone who has it, so personal details that the document does not need are left out. */
  audience?: "customer" | "public";
  qr?: QrImage | null;
};

/** GST state codes, as used in the first two digits of a GSTIN. */
const STATE_CODES: Record<string, string> = {
  "Jammu and Kashmir": "01", "Himachal Pradesh": "02", Punjab: "03", Chandigarh: "04", Uttarakhand: "05", Haryana: "06", Delhi: "07", Rajasthan: "08", "Uttar Pradesh": "09", Bihar: "10",
  Sikkim: "11", "Arunachal Pradesh": "12", Nagaland: "13", Manipur: "14", Mizoram: "15", Tripura: "16", Meghalaya: "17", Assam: "18", "West Bengal": "19", Jharkhand: "20", Odisha: "21",
  Chhattisgarh: "22", "Madhya Pradesh": "23", Gujarat: "24", "Dadra and Nagar Haveli and Daman and Diu": "26", Maharashtra: "27", Karnataka: "29", Goa: "30", Lakshadweep: "31", Kerala: "32",
  "Tamil Nadu": "33", Puducherry: "34", "Andaman and Nicobar Islands": "35", Telangana: "36", "Andhra Pradesh": "37", Ladakh: "38",
};
export const stateWithCode = (state: string) => (state && STATE_CODES[state] ? `${state} (${STATE_CODES[state]})` : state);

const rupees = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Always with paise, as amounts line up in columns: 1,600.00 */
export const plainAmount = (paise: number) => `${paise < 0 ? "−" : ""}${rupees.format(Math.abs(paise) / 100)}`;
export const amount = (paise: number) => `${paise < 0 ? "−" : ""}₹${rupees.format(Math.abs(paise) / 100)}`;

export function docDate(iso: string, timeZone: string, labels: ReceiptLabels, withTime = true) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  const hour = Number(parts.hour);
  return `${Number(parts.day)} ${labels.months[Number(parts.month) - 1]} ${parts.year}${withTime ? `, ${hour % 12 || 12}:${parts.minute} ${hour < 12 ? "am" : "pm"}` : ""}`;
}

/** Rule 46(e): from this taxable value, an unregistered customer's name and address belong on the invoice. */
export const CUSTOMER_REQUIRED_PAISE = 50_000_00;
const isGst = (sale: Pick<SaleView, "documentType">) => sale.documentType !== "bill";
const customerRequired = (sale: SaleView) => isGst(sale) && (Boolean(sale.customer?.gstin) || sale.totals.taxablePaise >= CUSTOMER_REQUIRED_PAISE);

/** For staff only: particulars that GST rules ask for and that were not recorded when the bill was made. */
export function missingParticulars(sale: SaleView): string[] {
  if (!isGst(sale)) return [];
  const out: string[] = [];
  if (sale.documentType === "tax_invoice" && sale.totals.taxablePaise >= CUSTOMER_REQUIRED_PAISE && !(sale.customer?.name && sale.customer.address)) out.push("the customer's name and address, needed from a taxable value of ₹50,000");
  if (sale.customer?.gstin && !sale.customer.address) out.push("the address of the GST-registered customer");
  if (sale.lines.some((l) => !l.hsnCode)) out.push("an HSN code on every product");
  return out;
}

type Item = { productName: string; articleNumber: string; sku: string; size: string; sizeSystem: string; colour: string };
function detailOf(i: Item, s: ReceiptSettings, L: ReceiptLabels) {
  const size = i.sizeSystem === "free" ? i.size : `${L.size} ${sizeSystemLabel(i.sizeSystem)} ${i.size}`;
  return [s.showArticle && i.articleNumber, s.showColour && i.colour, s.showSize && i.size && size, s.showSku && i.sku && `${L.sku} ${i.sku}`].filter(Boolean).join(", ");
}

const saleLines = (sale: SaleView, s: ReceiptSettings, L: ReceiptLabels, returned = false): DocLine[] =>
  sale.lines.map((l, i) => {
    const back = returned ? (sale.returned.find((r) => r.line === i)?.quantity ?? 0) : 0;
    return {
      name: l.productName,
      detail: detailOf(l, s, L),
      hsn: l.hsnCode,
      quantity: l.quantity,
      unitPaise: l.unitPricePaise,
      discountPaise: l.discountPaise + l.billDiscountPaise,
      taxablePaise: l.taxablePaise,
      rate: l.gstRate,
      cgstPaise: l.cgstPaise,
      sgstPaise: l.sgstPaise,
      igstPaise: l.igstPaise,
      totalPaise: l.totalPaise,
      note: back ? `${back} ${L.returnedNote}` : "",
    };
  });

function taxRows(lines: DocLine[]): TaxRow[] {
  const rows = new Map<string, TaxRow>();
  for (const l of lines) {
    const key = `${l.hsn}|${l.rate}`;
    const r = rows.get(key) ?? { hsn: l.hsn, rate: l.rate, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0 };
    r.taxablePaise += l.taxablePaise;
    r.cgstPaise += l.cgstPaise;
    r.sgstPaise += l.sgstPaise;
    r.igstPaise += l.igstPaise;
    rows.set(key, r);
  }
  return [...rows.values()].sort((a, b) => a.rate - b.rate || a.hsn.localeCompare(b.hsn));
}

const taxTotals = (t: { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number }, supply: ReceiptDoc["supply"], L: ReceiptLabels): DocRow[] =>
  supply === "none"
    ? []
    : [
        { label: L.taxable, value: amount(t.taxablePaise) },
        ...(supply === "inter" ? [{ label: "IGST", value: amount(t.igstPaise) }] : [{ label: "CGST", value: amount(t.cgstPaise) }, { label: "SGST", value: amount(t.sgstPaise) }]),
      ];
const roundRow = (paise: number, L: ReceiptLabels): DocRow[] => (paise ? [{ label: L.roundOff, value: `${paise > 0 ? "+" : ""}${amount(paise)}` }] : []);

function paymentRows(payments: SaleView["payments"], L: ReceiptLabels, isPublic: boolean): DocRow[] {
  return payments.flatMap((p) => [
    // An exchange's reference is the return's own number; other references are bank details, kept off public pages.
    { label: `${L.methods[p.method] ?? p.method}${p.reference && (!isPublic || p.method === "exchange") ? ` (${p.reference})` : ""}`, value: amount(p.amountPaise) },
    ...(p.method === "cash" && p.changePaise > 0 ? [{ label: L.cashReceived, value: amount(p.receivedPaise) }, { label: L.change, value: amount(p.changePaise) }] : []),
  ]);
}

function common(sale: SaleView, o: DocOptions, branch: string) {
  const { settings: s, shop } = o;
  const lang = o.lang ?? s.language;
  const L = LABELS[lang];
  const isPublic = o.audience === "public";
  const seller = sale.seller;
  // The branch's own address when it has one: that is the place the goods were sold from.
  const sameBranch = branch === seller.branchName;
  const address = (sameBranch && seller.branchAddress) || seller.address;
  const phone = (sameBranch && seller.branchPhone) || seller.phone;
  const c = sale.customer;
  const required = customerRequired(sale);
  const party: ReceiptDoc["party"] =
    c && (required || (s.showCustomer && !isPublic))
      ? { name: c.name, rows: [c.address, c.gstin && `GSTIN ${c.gstin}`, s.showCustomer && !isPublic && c.mobile ? `${L.mobile} ${c.mobile}` : ""].filter(Boolean) as string[] }
      : null;
  return {
    L,
    lang,
    isPublic,
    base: {
      kind: "sale" as DocKind,
      lang,
      labels: L,
      shop: {
        name: seller.name,
        branch: branch && branch !== seller.name ? branch : "",
        address,
        contact: s.showContact ? [phone, shop.email].filter(Boolean) : [],
        gstin: isGst(sale) ? seller.gstin : "",
        state: isGst(sale) ? stateWithCode(seller.state) : "",
        logoUrl: s.showLogo ? shop.logoUrl : null,
        logoSize: s.logoSize,
      },
      party,
      supply: sale.supplyType as ReceiptDoc["supply"],
      // Rule 5 of the CGST Rules: the words a composition dealer must print.
      statutory: sale.documentType === "bill_of_supply" ? ["Composition taxable person, not eligible to collect tax on supplies"] : [],
      thanks: s.thanks || L.thanks,
      footer: s.footer,
      policy: s.policy,
      signature: isGst(sale),
      qr: o.qr ?? null,
    },
  };
}

function saleDoc({ sale, returns }: SaleSource, o: DocOptions): ReceiptDoc {
  const { L, isPublic, base } = common(sale, o, sale.branchName);
  const s = o.settings;
  const t = sale.totals;
  const cancelled = sale.status === "cancelled";
  const lines = saleLines(sale, s, L, !cancelled);
  const kinds = { return: L.kindReturn, exchange: L.kindExchange, cancellation: L.kindCancellation };
  const place = stateWithCode(sale.placeOfSupply);
  const back = sale.returned.reduce((n, r) => n + r.quantity, 0);
  const since = sale.refundedPaise ? `. ${L.refunded} ${amount(sale.refundedPaise)}` : back && !cancelled ? `. ${back} ${L.returnedNote}` : "";
  return {
    ...base,
    number: sale.number,
    title: { tax_invoice: L.taxInvoice, bill_of_supply: L.billOfSupply, bill: L.receipt }[sale.documentType],
    subtitle: sale.documentType === "tax_invoice" && !cancelled ? L.original : "",
    banner: cancelled ? L.cancelled : "",
    facts: [
      { label: L.number, value: sale.number },
      { label: L.date, value: docDate(sale.createdAt, o.shop.timeZone, L) },
      // Made without internet: when it was sold, and the reference on the slip the customer may already have.
      ...(sale.offline ? [{ label: L.soldAt, value: docDate(sale.offline.soldAt, o.shop.timeZone, L) }, { label: L.provisional, value: sale.offline.reference }] : []),
      ...(s.showCashier && !isPublic ? [{ label: L.cashier, value: sale.cashierName }] : []),
      ...(sale.exchangeOf ? [{ label: L.exchangeOf, value: sale.exchangeOf.saleNumber }] : []),
      ...(sale.supplyType === "inter" ? [{ label: L.placeOfSupply, value: place }] : []),
    ],
    moreFacts:
      sale.documentType === "tax_invoice"
        ? [...(sale.supplyType === "intra" && place ? [{ label: L.placeOfSupply, value: place }] : []), { label: L.reverseCharge, value: L.no }]
        : [],
    groups: [{ heading: "", lines }],
    priceIncludesTax: sale.supplyType !== "none" && sale.taxMode === "inclusive",
    totals: [
      { label: `${L.goods} (${t.quantity} ${t.quantity === 1 ? L.pair : L.pairs})`, value: amount(t.grossPaise) },
      ...(t.discountPaise ? [{ label: L.lineDiscount, value: amount(-t.discountPaise) }] : []),
      ...(t.billDiscountPaise ? [{ label: L.billDiscount, value: amount(-t.billDiscountPaise) }] : []),
      ...taxTotals(t, base.supply, L),
      ...roundRow(t.roundOffPaise, L),
    ],
    grand: { label: L.total, value: amount(t.totalPaise) },
    settle: [],
    taxes: base.supply === "none" ? [] : taxRows(lines),
    payHeading: L.payment,
    payments: paymentRows(sale.payments, L, isPublic),
    status: (cancelled ? L.cancelled : t.totalPaise === 0 ? L.nothingDue : L.paid) + since,
    later: returns.flatMap((r) => [
      { label: `${kinds[r.kind]} ${r.number}, ${docDate(r.createdAt, o.shop.timeZone, L, false)}`, value: amount(r.totals.refundPaise) },
      ...r.refunds.map((f) => ({ label: `${L.refunded}, ${L.methods[f.method] ?? f.method}`, value: amount(f.amountPaise) })),
    ]),
  };
}

function returnDoc({ ret, sale, replacement }: ReturnSource, o: DocOptions): ReceiptDoc {
  const { L, isPublic, base } = common(sale, o, ret.branchName);
  const s = o.settings;
  const t = ret.totals;
  const gst = isGst(sale);
  const name = ret.kind === "exchange" ? L.exchangeReceipt : ret.kind === "cancellation" ? L.cancelReceipt : ret.refunds.length ? L.refundReceipt : L.returnReceipt;
  const lines: DocLine[] = ret.lines.map((l) => ({
    name: l.productName,
    detail: detailOf(l, s, L),
    hsn: l.hsnCode,
    quantity: l.quantity,
    unitPaise: null,
    discountPaise: 0,
    taxablePaise: l.taxablePaise,
    rate: l.gstRate,
    cgstPaise: l.cgstPaise,
    sgstPaise: l.sgstPaise,
    igstPaise: l.igstPaise,
    totalPaise: l.refundPaise,
    note: "",
  }));
  const x = ret.exchange;
  const paid = x && replacement ? replacement.payments.filter((p) => p.method !== "exchange") : [];
  return {
    ...base,
    kind: "return",
    number: ret.number,
    title: gst ? L.creditNote : name,
    subtitle: gst ? name : "",
    banner: "",
    facts: [
      { label: gst ? L.creditNumber : L.returnNumber, value: ret.number },
      { label: L.date, value: docDate(ret.createdAt, o.shop.timeZone, L) },
      { label: L.originalBill, value: `${ret.saleNumber}, ${docDate(sale.createdAt, o.shop.timeZone, L, false)}` },
      ...(x ? [{ label: L.newBill, value: x.saleNumber }] : []),
      ...(s.showCashier && !isPublic ? [{ label: L.cashier, value: ret.createdByName }] : []),
      ...(sale.supplyType === "inter" ? [{ label: L.placeOfSupply, value: stateWithCode(sale.placeOfSupply) }] : []),
    ],
    moreFacts: [],
    groups: [{ heading: ret.kind === "cancellation" ? L.goodsCancelled : L.goodsReturned, lines }, ...(replacement ? [{ heading: `${L.goodsGiven} (${replacement.number})`, lines: saleLines(replacement, s, L) }] : [])],
    priceIncludesTax: sale.supplyType !== "none" && sale.taxMode === "inclusive",
    totals: [...taxTotals(t, base.supply, L), ...roundRow(t.roundOffPaise, L)],
    grand: { label: ret.kind === "cancellation" ? L.cancelledValue : L.refundValue, value: amount(t.refundPaise) },
    settle: x ? [{ label: `${L.exchangeTotal} (${x.saleNumber})`, value: amount(x.totalPaise) }, ...(x.differencePaise > 0 ? [{ label: L.customerPaid, value: amount(x.differencePaise) }] : [])] : [],
    // The tax given back. The new bill carries its own.
    taxes: base.supply === "none" ? [] : taxRows(lines),
    payHeading: paid.length ? L.payment : L.refund,
    payments: [
      ...paymentRows(paid, L, isPublic),
      ...ret.refunds.map((f) => ({ label: `${L.refunded}, ${L.methods[f.method] ?? f.method}${f.reference && !isPublic ? ` (${f.reference})` : ""}`, value: amount(f.amountPaise) })),
    ],
    status: ret.refunds.length || paid.length ? "" : L.noRefund,
    later: [],
  };
}

export function buildReceipt(source: ReceiptSource, options: DocOptions): ReceiptDoc {
  return source.kind === "sale" ? saleDoc(source, options) : returnDoc(source, options);
}
