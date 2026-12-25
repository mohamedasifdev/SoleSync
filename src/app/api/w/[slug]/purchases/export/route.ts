import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { rupees, toCsv } from "@/lib/inventory/csv";
import { formatDate, labelOf, PAYMENT_METHODS } from "@/lib/purchases/constants";
import { statement } from "@/lib/purchases/queries";
import { authorizeApi } from "@/lib/rbac/api";
import { PurchaseInvoice, SupplierPayment } from "@/models/Purchasing";
import { Supplier } from "@/models/Supplier";

/** CSV downloads of financial records: a supplier's statement, the invoice register and payments. Owners only. */
export async function GET(request: NextRequest, { params }: RouteContext<"/api/w/[slug]/purchases/export">) {
  const { slug } = await params;
  const auth = await authorizeApi(slug, "purchases.finance");
  if ("response" in auth) return auth.response;
  const { ctx } = auth;
  const q = request.nextUrl.searchParams;
  const type = q.get("type");

  let csv: string;
  let name = String(type);
  try {
    if (type === "ledger") {
      const supplierId = q.get("supplier") ?? "";
      const data = await statement(ctx, supplierId, q.get("from") ?? undefined, q.get("to") ?? undefined);
      const supplier = data ? await Supplier.findOne({ _id: supplierId, shopId: ctx.shop.id }).select("name").lean() : null;
      if (!data || !supplier) return NextResponse.json({ error: "not_found", message: "Supplier not found." }, { status: 404 });
      name = `statement-${supplier.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}`;
      csv = toCsv(
        ["Date", "Type", "Reference", "Note", "Paid or returned", "Billed", "Balance payable"],
        [
          ["", "Balance brought forward", "", "", null, null, rupees(data.opening)],
          ...data.rows.map((r) => [formatDate(r.date), r.label, r.refNumber, r.note, rupees(r.debit || null), rupees(r.credit || null), rupees(r.balance)]),
          ["", "Closing balance", "", "", rupees(data.debit), rupees(data.credit), rupees(data.closing)],
        ],
      );
    } else if (type === "invoices") {
      const rows = await PurchaseInvoice.find({ shopId: ctx.shop.id }).sort({ invoiceDate: 1, createdAt: 1 }).limit(10_000).lean();
      csv = toCsv(
        ["Purchase no.", "Supplier invoice no.", "Supplier", "GSTIN", "Date", "Due date", "Branch", "Status", "Taxable", "CGST", "SGST", "IGST", "Freight and charges", "Round off", "Total", "Paid", "Returned", "Outstanding"],
        rows.map((i) => [
          i.number,
          i.supplierInvoiceNo,
          i.supplierName,
          i.supplierGstin,
          i.invoiceDate,
          i.dueDate,
          i.branchName,
          i.status,
          rupees(i.totals.taxablePaise),
          rupees(i.totals.cgstPaise),
          rupees(i.totals.sgstPaise),
          rupees(i.totals.igstPaise),
          rupees(i.totals.chargesPaise),
          rupees(i.totals.roundOffPaise),
          rupees(i.totalPaise),
          rupees(i.paidPaise),
          rupees(i.creditedPaise),
          rupees(i.outstandingPaise),
        ]),
      );
    } else if (type === "payments") {
      const rows = await SupplierPayment.find({ shopId: ctx.shop.id }).sort({ date: 1, createdAt: 1 }).limit(10_000).lean();
      csv = toCsv(
        ["Payment no.", "Supplier", "Date", "Method", "Reference", "Amount", "Unused advance", "Status", "Recorded by"],
        rows.map((p) => [p.number, p.supplierName, p.date, labelOf(PAYMENT_METHODS, p.method), p.reference, rupees(p.amountPaise), rupees(p.unallocatedPaise), p.status, p.createdByName]),
      );
    } else return NextResponse.json({ error: "bad_request", message: "Unknown export." }, { status: 400 });
  } catch (error) {
    console.error("[purchase export] failed", error);
    return NextResponse.json({ error: "failed", message: "The export could not be created. Try again." }, { status: 500 });
  }

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${ctx.shop.slug}-${name}-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
