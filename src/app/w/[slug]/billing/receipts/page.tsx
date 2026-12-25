import type { Metadata } from "next";
import { PageHeader, SubNav } from "@/components/inventory/layout";
import { Shell } from "@/components/purchases/Shell";
import { ReceiptSettingsForm } from "@/components/receipts/ReceiptSettingsForm";
import { billingTabs } from "@/components/sales/shared";
import { requireWorkspace } from "@/lib/rbac/context";
import { receiptShop } from "@/lib/receipts/documents";
import { receiptBaseUrl } from "@/lib/receipts/links";
import { qrImage } from "@/lib/receipts/qr";
import { sampleBill } from "@/lib/receipts/sample";
import { billingSetup, sellerSnapshot } from "@/lib/sales/common";
import { listHeld } from "@/lib/sales/queries";

export const metadata: Metadata = { title: "Invoices and receipts", robots: { index: false } };

export default function ReceiptSettingsPage(props: PageProps<"/w/[slug]/billing/receipts">) {
  return (
    <Shell>
      <Settings {...props} />
    </Shell>
  );
}

async function Settings({ params }: PageProps<"/w/[slug]/billing/receipts">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "settings.manage");
  const branch = ctx.currentBranch ?? ctx.branches[0];
  const [setup, shop, held] = await Promise.all([billingSetup(ctx), receiptShop(ctx.shop.id), listHeld(ctx, branch?.id)]);
  const seller = await sellerSnapshot(ctx, setup, branch.id);
  const base = receiptBaseUrl();
  return (
    <>
      <PageHeader title="Invoices and receipts" description="How bills look on paper and on customers' phones. The amounts on saved bills never change." />
      <SubNav label="Billing sections" current="receipts" items={billingTabs(ctx.shop.slug, held.length, true)} />
      <ReceiptSettingsForm
        slug={ctx.shop.slug}
        initial={shop.settings}
        sample={sampleBill(seller, { documentType: setup.documentType, taxMode: setup.settings.taxMode, roundOff: setup.settings.roundOff, now: new Date().toISOString() })}
        shop={{ logoUrl: shop.logoUrl, email: shop.email, timeZone: shop.timeZone }}
        // The sample opens the home page. It has the length of a real link, so it prints at the real density.
        qr={qrImage(`${base ?? "https://solesync.example"}/?sample=${"x".repeat(24)}`)}
        hasLogo={shop.logoUrl !== null}
        gst={setup.documentType !== "bill"}
        linksReady={base !== null}
      />
    </>
  );
}
