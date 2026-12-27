import { usesOwnTab } from "@/components/receipts/print";
import { supplyTypeOf } from "@/lib/sales/constants";
import type { SaleView } from "@/lib/sales/queries";
import { renderReceipt } from "@/lib/receipts/html";
import { buildReceipt, docDate, type ReceiptDoc } from "@/lib/receipts/model";
import type { ReceiptFormat, ReceiptLanguage } from "@/lib/receipts/settings";
import { openStamp } from "./access";
import type { LocalSale, Rules } from "./db";

/**
 * Receipts drawn on the counter. Before a bill is synchronized its receipt is
 * provisional: it carries the counter's reference, says it is not a tax
 * invoice, and has no signature line and no QR code. Afterwards the counter
 * only shows which official number replaced it.
 */

const TEXT = {
  en: { title: "Provisional bill", banner: "Not a tax invoice", print: "Print", number: "Reference", next: "This sale was made without internet. The shop issues the final bill with its own number once it is connected.", final: "Final bill" },
  ta: { title: "தற்காலிக ரசீது", banner: "இது வரி விலைப்பட்டியல் அல்ல", print: "அச்சிடு", number: "குறிப்பு எண்", next: "இணையம் இல்லாமல் செய்யப்பட்ட விற்பனை. இணைப்பு வந்ததும் கடை இறுதி ரசீதை அதன் எண்ணுடன் வழங்கும்.", final: "இறுதி ரசீது" },
} as const;

/** The bill in the shape the receipt designs expect. Shown only; the server keeps its own. */
export function saleViewOf(s: LocalSale): SaleView {
  const p = s.payload;
  const stamp = openStamp(p.stamp);
  return {
    _id: p.operationId, shopId: p.shopId, branchId: p.branchId, branchName: stamp.seller.branchName, number: s.reference, date: "", createdAt: new Date(s.soldAt).toISOString(), updatedAt: "",
    documentType: stamp.documentType, seller: stamp.seller, customerId: null, customer: p.customer ? { name: p.customer.name, mobile: p.customer.mobile, email: "", address: "", gstin: "" } : null,
    cashierId: p.userId, cashierName: p.cashierName,
    lines: p.lines.map((l, i) => ({ ...l.item, quantity: l.quantity, unitPricePaise: l.unitPricePaise ?? l.item.pricePaise, listPricePaise: l.item.pricePaise, discount: l.discount, costPaise: 0, costSource: "none", priceKept: false, ...s.amounts[i] })),
    billDiscount: p.billDiscount, taxMode: stamp.taxMode, supplyType: supplyTypeOf(stamp.chargesGst, stamp.state, p.placeOfSupply), placeOfSupply: p.placeOfSupply || stamp.state, totals: s.totals,
    payments: p.payments.map((x) => ({ ...x, changePaise: x.receivedPaise - x.amountPaise, verification: "manual" })),
    discountApprovedBy: "", notes: p.notes, heldBillId: null, exchangeOf: null, status: "completed", returned: [], refundedPaise: 0,
  } as unknown as SaleView;
}

const shopOf = (rules: Rules) => ({ logoUrl: rules.logo, email: rules.workspace.shop.email, timeZone: rules.stamp.timeZone });

export function provisionalDoc(s: LocalSale, rules: Rules, lang?: ReceiptLanguage): ReceiptDoc {
  const doc = buildReceipt({ kind: "sale", sale: saleViewOf(s), returns: [] }, { settings: rules.workspace.shop.receipts, shop: shopOf(rules), lang });
  const t = TEXT[doc.lang];
  return {
    ...doc,
    title: t.title,
    subtitle: "",
    // Boxed at the top on every paper size.
    banner: t.banner,
    signature: false,
    qr: null,
    moreFacts: [],
    facts: [{ label: t.number, value: s.reference }, { label: doc.labels.date, value: docDate(new Date(s.soldAt).toISOString(), rules.stamp.timeZone, doc.labels) }, ...(s.saleNumber ? [{ label: t.final, value: s.saleNumber }] : []), ...doc.facts.slice(2)],
    statutory: [...(s.saleNumber ? [] : [t.next]), ...doc.statutory],
  };
}

/** A copy of an official bill that was downloaded while online. */
export const cachedDoc = (sale: SaleView, rules: Rules, lang?: ReceiptLanguage) => buildReceipt({ kind: "sale", sale, returns: [] }, { settings: rules.workspace.shop.receipts, shop: shopOf(rules), lang });

/** Prints a receipt made on this page: in a hidden frame, or in its own tab on phones and tablets. */
export async function printDoc(doc: ReceiptDoc, format: ReceiptFormat, host: HTMLElement) {
  if (usesOwnTab()) {
    const tab = window.open("", "_blank");
    if (!tab) throw new Error("The browser blocked the print page. Allow pop-ups for SoleSync, then try again.");
    tab.document.write(renderReceipt(doc, format, { bar: { formats: [], print: TEXT[doc.lang].print }, auto: true }));
    tab.document.close();
    return;
  }
  const frame = document.createElement("iframe");
  frame.title = "Bill to print";
  frame.tabIndex = -1;
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0";
  await new Promise<void>((resolve) => {
    frame.onload = () => resolve();
    frame.srcdoc = renderReceipt(doc, format);
    host.replaceChildren(frame);
  });
  const view = frame.contentWindow as (Window & { receiptReady?: Promise<unknown> }) | null;
  if (!view) throw new Error("The print window could not be opened.");
  await view.receiptReady;
  view.focus();
  view.print();
}
