import type { SaleView } from "@/lib/sales/queries";
import { NO_DISCOUNT, priceSale } from "@/lib/sales/pricing";
import type { DocumentType } from "@/lib/sales/constants";
import type { SaleSource } from "./model";

/** An example bill for the settings preview. It exists only on the screen and is never saved or counted. */
export function sampleBill(seller: SaleView["seller"], o: { documentType: DocumentType; taxMode: SaleView["taxMode"]; roundOff: boolean; now: string }): SaleSource {
  const supplyType = o.documentType === "tax_invoice" ? "intra" : "none";
  const items = [
    { productName: "Sample leather shoe", articleNumber: "SAMPLE-1", sku: "SAMPLE1-TAN-8", size: "8", colour: "Tan", unitPricePaise: 149900, quantity: 1, discount: { kind: "percent" as const, value: 1000 } },
    { productName: "Sample sandal", articleNumber: "SAMPLE-2", sku: "SAMPLE2-BLK-7", size: "7", colour: "Black", unitPricePaise: 49900, quantity: 2, discount: NO_DISCOUNT },
  ].map((l) => ({ ...l, variantId: "", productId: "", sizeSystem: "uk", colourHex: "", hsnCode: supplyType === "none" ? "" : "6403", gstRate: supplyType === "none" ? 0 : 5, mrpPaise: l.unitPricePaise, listPricePaise: l.unitPricePaise, costPaise: 0, costSource: "none" as const, priceKept: false }));
  const p = priceSale({ lines: items, billDiscount: NO_DISCOUNT, taxMode: o.taxMode, supplyType, roundOff: o.roundOff });
  const total = p.totals.totalPaise;
  const received = Math.ceil(total / 50_000) * 50_000;
  const sale = {
    _id: "", shopId: "", branchId: "", branchName: seller.branchName, number: "INV/SAMPLE", date: "", createdAt: o.now, updatedAt: o.now,
    documentType: o.documentType, seller, customerId: null,
    customer: { name: "Sample customer", mobile: "9XXXXXXXXX", email: "", address: "", gstin: "" },
    cashierId: "", cashierName: "Sample cashier",
    lines: items.map((l, i) => ({ ...l, ...p.lines[i] })),
    billDiscount: NO_DISCOUNT, taxMode: o.taxMode, supplyType, placeOfSupply: seller.state, totals: p.totals,
    payments: [{ method: "cash", amountPaise: total, reference: "", receivedPaise: received, changePaise: received - total, verification: "manual" }],
    discountApprovedBy: "", notes: "", heldBillId: null, exchangeOf: null, status: "completed", returned: [], refundedPaise: 0,
  } as SaleView;
  return { kind: "sale", sale, returns: [] };
}
