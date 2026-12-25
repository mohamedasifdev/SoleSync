import type { Metadata } from "next";
import { PauseCircle } from "lucide-react";
import Link from "next/link";
import { cancelHeldAction, decideHeldAction } from "@/app/actions/sales";
import { Empty, PageHeader, SubNav } from "@/components/inventory/layout";
import { ConfirmAction } from "@/components/purchases/controls";
import { Shell } from "@/components/purchases/Shell";
import { SalePill, billingTabs, when } from "@/components/sales/shared";
import { primarySmall } from "@/components/workspace/styles";
import { shopTimeZone } from "@/lib/dashboard/data";
import { formatPaise } from "@/lib/inventory/constants";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { listHeld } from "@/lib/sales/queries";

export const metadata: Metadata = { title: "Held bills", robots: { index: false } };

export default function HeldPage(props: PageProps<"/w/[slug]/billing/held">) {
  return (
    <Shell>
      <Held {...props} />
    </Shell>
  );
}

async function Held({ params }: PageProps<"/w/[slug]/billing/held">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "billing.operate");
  const [rows, timeZone] = await Promise.all([listHeld(ctx), shopTimeZone(ctx)]);
  const decides = can(ctx, "sales.all");
  const branchName = new Map(ctx.branches.map((b) => [b.id, b.name]));
  const here = rows.filter((r) => r.branchId === ctx.currentBranch?.id).length;
  return (
    <>
      <PageHeader title="Held bills" description={decides ? "Unfinished bills at your branches. Stock is not kept aside for them." : "Your unfinished bills. Stock is not kept aside for them."} />
      <SubNav label="Billing sections" current="held" items={billingTabs(ctx.shop.slug, here, can(ctx, "settings.manage"))} />
      {rows.length === 0 ? (
        <div className="card mt-5">
          <Empty icon={<PauseCircle className="size-5" aria-hidden="true" />} title="No held bills">
            Hold a bill at the counter to serve someone else while a customer decides.
          </Empty>
        </div>
      ) : (
        <ul className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((r) => {
            const other = r.branchId !== ctx.currentBranch?.id;
            const bp = r.approval.discountBp / 100;
            return (
              <li key={r._id} className="card flex min-w-0 flex-col gap-4 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-bold break-words text-ink">{r.label || r.summary.customerName || "Held bill"}</h2>
                    <p className="text-sm text-muted">
                      {r.createdByName}, {when(r.updatedAt, timeZone)}
                      {ctx.branches.length > 1 && `, ${branchName.get(r.branchId) ?? ""}`}
                    </p>
                  </div>
                  <p className="shrink-0 text-end font-bold text-ink tabular-nums">
                    {formatPaise(r.summary.totalPaise)}
                    <span className="block text-xs font-normal text-muted">
                      {r.summary.pairs} {r.summary.pairs === 1 ? "pair" : "pairs"}
                    </span>
                  </p>
                </div>
                <p className="text-sm text-ink-soft">{r.summary.items}</p>
                {r.approval.status !== "none" && (
                  <p className="flex flex-wrap items-center gap-2 text-sm text-ink-soft">
                    <SalePill kind={r.approval.status} />
                    {bp > 0 && `${bp}% off the selling price`}
                    {r.approval.byName && r.approval.status !== "requested" && ` by ${r.approval.byName}`}
                  </p>
                )}
                <div className="mt-auto flex flex-wrap items-center gap-2">
                  {other ? (
                    <p className="text-sm text-muted">Switch to {branchName.get(r.branchId)} to open this bill.</p>
                  ) : (
                    <Link href={`/w/${ctx.shop.slug}/billing?held=${r._id}`} className={primarySmall}>
                      Open bill
                    </Link>
                  )}
                  {decides && r.approval.status === "requested" && (
                    <>
                      <ConfirmAction
                        label="Approve"
                        title={`Approve ${bp}% discount?`}
                        body={`${r.createdByName} can then bill exactly this cart for ${formatPaise(r.summary.totalPaise)}. Any change to it needs a new approval.`}
                        confirmLabel="Approve discount"
                        action={async () => {
                          "use server";
                          return decideHeldAction(slug, r._id, true);
                        }}
                      />
                      <ConfirmAction
                        label="Decline"
                        tone="danger"
                        title="Decline this discount?"
                        body="The bill stays held. It can be billed with a smaller discount."
                        confirmLabel="Decline"
                        action={async () => {
                          "use server";
                          return decideHeldAction(slug, r._id, false);
                        }}
                      />
                    </>
                  )}
                  <ConfirmAction
                    label="Cancel"
                    tone="danger"
                    title="Cancel this held bill?"
                    body="It is taken off the list. No stock or money has moved."
                    confirmLabel="Cancel held bill"
                    action={async () => {
                      "use server";
                      return cancelHeldAction(slug, r._id);
                    }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
