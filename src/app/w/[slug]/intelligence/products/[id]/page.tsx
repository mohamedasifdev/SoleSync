import type { Metadata } from "next";
import { FilePlus2 } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/inventory/layout";
import { Swatch } from "@/components/inventory/kit";
import { loadIntelPage } from "@/components/intelligence/Frame";
import { Calculate } from "@/components/intelligence/actions";
import { Figures, FreshLine, Panel, RiskBadge, StateBadge } from "@/components/intelligence/parts";
import { Shell } from "@/components/purchases/Shell";
import { ReportChart } from "@/components/reports/charts";
import { primarySmall, secondarySmall } from "@/components/workspace/styles";
import { formatPaise, compareSizes } from "@/lib/inventory/constants";
import { orderHref, transferHref } from "@/lib/intelligence/links";
import { METHODS } from "@/lib/intelligence/models";
import { loadReturns } from "@/lib/intelligence/returns";
import { buyReason, cellName, guessText, LEAD_TEXT, pairs, rangeText, sourceLabel, stateHelp, weeklyChart, whole } from "@/lib/intelligence/views";
import { formatDate } from "@/lib/purchases/constants";
import { can } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Product forecast", robots: { index: false } };

export default function ProductForecastPage(props: PageProps<"/w/[slug]/intelligence/products/[id]">) {
  return (
    <Shell>
      <ProductForecast {...props} />
    </Shell>
  );
}

async function ProductForecast(props: PageProps<"/w/[slug]/intelligence/products/[id]">) {
  const { id } = await props.params;
  if (!/^[a-f0-9]{24}$/i.test(id)) notFound();
  const page = await loadIntelPage({ params: props.params, searchParams: props.searchParams.then(({ branch }) => ({ branch })) }, { product: id });
  const { ctx, slug, plan } = page;
  const run = plan.fresh.run;
  const p = plan.products[0];
  const w = `/w/${slug}/intelligence`;
  if (!p) {
    if (run && !plan.unknown) notFound();
    return (
      <>
        <PageHeader title="Product forecast" back={{ href: `${w}/demand`, label: "Demand" }} actions={<Calculate slug={slug} auto={false} first />} />
        <p className="card mt-6 px-6 py-12 text-center text-sm text-muted">This product is newer than the last calculation. Calculate again to include it.</p>
      </>
    );
  }
  const back = (await loadReturns(ctx, { product: id, branch: plan.branch?.id })).products[0];
  const names = new Map(plan.branches.map((b) => [b.id, b.name]));
  const seen = plan.branches.filter((b) => !plan.branch || b.id === plan.branch.id);
  const chart = p.ranges.length ? weeklyChart("weekly", "Pairs sold and expected", run!.to, { ranges: p.ranges, weekly: p.weekly }, false) : null;
  const tested = run!.tests[p.sold91 / 91 >= 0.2 ? "steady" : "sparse"];
  const days = p.lead.days + plan.settings.coverDays;
  const example = p.cells.filter((c) => c.advice.buy > 0).sort((a, b) => b.advice.buy - a.advice.buy)[0];
  const order = can(ctx, "purchases.order");
  return (
    <>
      <PageHeader
        title={p.name}
        description={[p.article, p.brand, p.category].filter(Boolean).join(", ")}
        back={{ href: `${w}/demand`, label: "Demand" }}
        actions={
          can(ctx, "inventory.view") && (
            <Link href={`/w/${slug}/products/${p.id}`} className={secondarySmall}>
              Open product
            </Link>
          )
        }
      />
      <FreshLine plan={plan} />
      <div className="mt-5 grid grid-cols-1 gap-5">
        <Figures
          items={[
            ...[7, 15, 30].map((n, k) => ({ key: String(n), label: `Next ${n} days`, value: p.ranges[k] ? pairs(p.ranges[k].guess).replace(/^0 pairs$/, guessText(p.ranges[k].guess) === "0" ? "0 pairs" : "Less than 1 pair") : "Not known", note: p.ranges[k] ? `Likely ${rangeText(p.ranges[k])}` : undefined })),
            { key: "stock", label: "In stock", value: whole(p.stock), note: p.incoming ? `${p.incoming} more on order` : p.stockCost !== null ? `${formatPaise(p.stockCost)} at cost` : undefined },
            { key: "buy", label: "Pairs to order", value: whole(p.buy), note: p.buy && p.buyCost !== null ? `About ${formatPaise(p.buyCost)}` : undefined },
          ]}
        />
        {chart && <ReportChart chart={chart} />}
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
          <Panel title="Where this comes from" action={<StateBadge state={p.state} />}>
            <div className="grid gap-2 text-sm text-ink-soft">
              <p>{stateHelp[p.state]}</p>
              {p.ranges.length > 0 && (
                <p>
                  Method: <strong className="font-semibold text-ink">{sourceLabel(p.source)}</strong>. {p.source in METHODS && METHODS[p.source as keyof typeof METHODS].about}
                </p>
              )}
              {p.missing.length > 0 && (
                <ul className="grid list-disc gap-1 ps-5">
                  {p.missing.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
              )}
              <p>
                Sold {pairs(p.sold28)} in 4 weeks, {whole(p.sold91)} in 13 weeks and {whole(p.sold365)} in a year, up to {formatDate(run!.to)}.
                {p.change !== null && ` Its pace is ${Math.round(Math.abs(p.change) * 100)}% ${p.change > 0 ? "above" : "below"} that of the 9 weeks before.`}
              </p>
              {p.state === "evaluated" && tested?.enough && (
                <p>
                  Tested on past weeks, the 30-day forecasts of such products were off by {whole(tested.score[2].wape! * 100)}% of the pairs sold, and the real sales fell inside the range {whole((tested.inside[2] ?? 0) * 100)}% of the time.
                </p>
              )}
              <p className="text-muted">A forecast says what is likely from past sales. It does not know why, and cannot foresee a new competitor, a school opening or a sold-out supplier.</p>
            </div>
          </Panel>
          <Panel title="What to do">
            <div className="grid gap-3 text-sm text-ink-soft">
              {p.risk.level === "dead" || p.risk.level === "slow" ? (
                <p>
                  <strong className="font-semibold text-ink">{p.risk.level === "dead" ? "This product may be dead stock." : "This product sells slowly."}</strong> {p.risk.actions.join(". ")}. Nothing is suggested to order, however low the stock is.
                </p>
              ) : example ? (
                <>
                  <p>
                    <strong className="font-semibold text-ink">Order {pairs(p.buy)}.</strong> For {cellName(p, example)}
                    {seen.length > 1 && ` at ${names.get(example.b)}`}: {buyReason(example.advice, example.incoming, days).toLowerCase().replace(/\.$/, "")}, that is {pairs(example.advice.buy)}.
                  </p>
                  {order && (
                    <div className="flex flex-wrap gap-2">
                      {seen.flatMap((b) => {
                        const cells = p.cells.filter((c) => c.b === b.id && c.advice.buy > 0);
                        return cells.length
                          ? [
                              <Link key={b.id} href={orderHref(slug, { supplierId: p.supplierId, branchId: b.id, items: cells.map((c) => ({ variantId: c.v, quantity: c.advice.buy })) })} className={primarySmall}>
                                <FilePlus2 className="size-4" aria-hidden="true" />
                                Prepare order{seen.length > 1 && ` for ${b.name}`}
                              </Link>,
                            ]
                          : [];
                      })}
                    </div>
                  )}
                </>
              ) : (
                <p>{p.state === "none" ? "Without a forecast nothing is suggested. Order by your own judgement." : p.orderIn !== null ? `Enough for now. The first size reaches its reorder point in about ${p.orderIn} days if it sells as expected.` : "Nothing to order."}</p>
              )}
              <p>
                A delivery takes about {p.lead.days} {p.lead.days === 1 ? "day" : "days"} ({LEAD_TEXT[p.lead.from]}).
              </p>
              {p.excess > 0 && <p>About {pairs(p.excess)} more than {plan.limits.overstockDays} days of expected sales are in stock or on order.</p>}
              {p.moves.length > 0 && (
                <p>
                  Before ordering, look at moving {p.moves.map((m) => `${m.quantity} of ${cellName(p, m)} from ${names.get(m.from)} to ${names.get(m.to)}`).join(", ")}.{" "}
                  {can(ctx, "inventory.transfer") && (
                    <Link href={transferHref(slug, { from: p.moves[0].from, to: p.moves[0].to, items: p.moves.filter((m) => m.from === p.moves[0].from && m.to === p.moves[0].to).map((m) => ({ variantId: m.v, quantity: m.quantity })) })} className="font-semibold text-forest-800 hover:underline">
                      Prepare the transfer
                    </Link>
                  )}
                </p>
              )}
            </div>
          </Panel>
        </div>
        <section aria-labelledby="cells" className="card min-w-0 overflow-hidden">
          <div className="px-5 pt-5 pb-3 sm:px-6">
            <h2 id="cells" className="text-base font-bold text-ink">
              Sizes and branches
            </h2>
            <p className="mt-0.5 text-sm text-muted">The product&rsquo;s forecast shared out by what sold where{p.sold91 < 10 ? ", leaning on how sizes usually sell in its category" : ""}. One size sells by ones and twos, so read these as a guide.</p>
          </div>
          <div className="relative overflow-x-auto border-t border-line" tabIndex={0} role="region" aria-label="Sizes and branches">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  {["Size", ...(seen.length > 1 ? ["Branch"] : []), "Sold, 13 weeks", "Time in stock", "Expected, 30 days", "In stock", "On order", "Reserve", "Lasts, days", "To order", ""].map((h, i) => (
                    <th key={i} scope="col" className={`px-3 py-2.5 align-bottom font-medium first:ps-5 last:pe-5 ${i === 0 || h === "Branch" || h === "" ? "text-start" : "text-end"}`}>
                      {h || <span className="sr-only">State</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...p.cells].sort((a, b) => a.colour.localeCompare(b.colour) || compareSizes(a.size, b.size) || (names.get(a.b) ?? "").localeCompare(names.get(b.b) ?? "")).map((c) => (
                  <tr key={`${c.v}${c.b}`} className="border-b border-line/70 text-ink-soft last:border-0">
                    <th scope="row" className="px-3 py-2.5 ps-5 text-start font-semibold whitespace-nowrap text-ink">
                      <span className="inline-flex items-center gap-2">
                        <Swatch hex={c.hex} />
                        {cellName(p, c)}
                      </span>
                    </th>
                    {seen.length > 1 && <td className="px-3 py-2.5 whitespace-nowrap">{names.get(c.b)}</td>}
                    {[c.sold91, `${Math.round(c.there * 100)}%`, Math.round(c.perDay * 300) / 10, c.stock, c.incoming, c.advice.safety, c.advice.lasts ?? "–"].map((v, i) => (
                      <td key={i} className="px-3 py-2.5 text-end tabular-nums">
                        {v}
                        {i === 3 && c.held > 0 && <span className="block text-xs text-muted">{c.held} held offline</span>}
                      </td>
                    ))}
                    <td className="px-3 py-2.5 text-end font-bold text-ink tabular-nums">{c.advice.buy || "–"}</td>
                    <td className="px-3 py-2.5 pe-5">{c.perDay > 0 && c.advice.risk !== "low" && p.risk.level !== "dead" && <RiskBadge risk={c.advice.risk} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        {(p.risk.level !== "none" || back) && (
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
            {p.risk.level !== "none" && (
              <Panel title="Signs of slow stock" note={`${p.risk.points} of 100 points by fixed rules, from 30 on it counts as slow.`}>
                <ul className="grid gap-1.5 text-sm text-ink-soft">
                  {p.risk.reasons.map((r) => (
                    <li key={r.text} className="flex justify-between gap-4">
                      <span>{r.text}</span>
                      <span className="shrink-0 text-muted tabular-nums">{r.points > 0 ? `+${r.points}` : `−${-r.points}`}</span>
                    </li>
                  ))}
                </ul>
              </Panel>
            )}
            {back && (
              <Panel title="Returns and exchanges" note="Last 12 months, counted from the records.">
                <p className="text-sm text-ink-soft">
                  {back.returned} returned and {back.exchanged} exchanged of {back.sold} sold. For size {back.size}, colour {back.colour}, quality {back.quality}, other reasons {back.other}.{back.high && " That is clearly more than usual in this shop."}
                  {back.fit && ` It may run ${back.fit}: ${Math.max(back.up, back.down)} of ${back.up + back.down} took a ${back.fit === "small" ? "larger" : "smaller"} size instead.`}
                </p>
              </Panel>
            )}
          </div>
        )}
      </div>
    </>
  );
}
