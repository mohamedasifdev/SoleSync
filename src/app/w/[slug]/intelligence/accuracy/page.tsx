import type { Metadata } from "next";
import { Shell } from "@/components/purchases/Shell";
import { IntelFrame, loadIntelPage } from "@/components/intelligence/Frame";
import { EventsForm, PlanForm } from "@/components/intelligence/actions";
import { Figures, Panel, StateBadge } from "@/components/intelligence/parts";
import { TableView } from "@/components/reports/pieces";
import { STATES, type Level, type State } from "@/lib/intelligence/engine";
import { HORIZONS, METHODS } from "@/lib/intelligence/models";
import { pairs, rangeText, stateHelp, whole } from "@/lib/intelligence/views";
import { addDays, formatDate } from "@/lib/purchases/constants";
import { can } from "@/lib/rbac/context";

export const metadata: Metadata = { title: "Forecast data and accuracy", robots: { index: false } };

export default function AccuracyPage(props: PageProps<"/w/[slug]/intelligence/accuracy">) {
  return (
    <Shell>
      <Accuracy {...props} />
    </Shell>
  );
}

const LEVEL: Record<Level, string> = { shop: "Whole shop", branch: "Branches", category: "Categories", steady: "Products that sell every week", sparse: "Products that sell now and then", cell: "One size at one branch" };
const pct = (x: number | null | undefined) => (x === null || x === undefined ? null : Math.round(x * 100));

async function Accuracy(props: PageProps<"/w/[slug]/intelligence/accuracy">) {
  const page = await loadIntelPage(props);
  const { ctx, slug, plan } = page;
  const run = plan.fresh.run;
  const manage = can(ctx, "intelligence.manage");
  // Whole-shop counts and tests are the owner's; a manager sees how the methods did, without the shop's volumes.
  const c = plan.whole ? run?.counts : null;
  const tests = run ? (Object.keys(LEVEL) as Level[]).flatMap((level) => (run.tests[level] ? [{ level, t: run.tests[level]! }] : [])) : [];
  const states = (Object.keys(STATES) as State[]).map((s) => ({ s, n: plan.products.filter((p) => p.state === s).length }));
  const missing = c
    ? [
        ...(c.days < 210 ? [`The records start ${c.days} days ago. From about 7 months on, the methods can be tested properly; from 13 months on, last year's season can be used.`] : c.days < 420 ? ["The records do not reach back 13 months yet, so last year's season cannot be used."] : []),
        ...(c.noCategory ? [`${pairsOf(c.noCategory, "product")} without a category. New ones among them cannot be estimated from similar products.`] : []),
        ...(c.noCost ? [`${pairsOf(c.noCost, "product")} without a purchase cost. The cost of an order is not shown for them.`] : []),
        ...(c.noSupplier ? [`${pairsOf(c.noSupplier, "product")} never received from a supplier in SoleSync. The usual delivery time is assumed for them.`] : []),
        ...(c.ignored ? [`${pairs(c.ignored)} sold belong to products since archived or deleted, and are left out.`] : []),
        ...(c.waitingBills ? [`${c.waitingBills} offline ${c.waitingBills === 1 ? "bill" : "bills"} had not been recorded when this was calculated.`] : []),
      ]
    : [];
  const effects = new Map((run?.events ?? []).map((e) => [`${e.name}|${addDays(run!.from, e.from)}`, e]));
  const check = plan.whole ? run?.check : null;
  return (
    <IntelFrame page={page} tab="accuracy" title="Data and accuracy" description="What the forecast rests on, how it did when tested on this shop's own past, and the settings it uses." filters={false}>
      {c && (
        <Figures
          items={[
            { key: "days", label: "Days of records", value: whole(c.days), note: `${formatDate(run!.from)} to ${formatDate(run!.to)}` },
            { key: "bills", label: "Bills read", value: whole(c.bills), note: `${whole(c.pairs)} pairs` },
            { key: "undone", label: "Taken out again", value: pairs(c.undone), note: "Cancelled or exchanged" },
            { key: "products", label: "Products that sold", value: `${whole(c.withSales)} of ${whole(c.products)}` },
          ]}
        />
      )}
      <Panel title="What kind of answer products get">
        <ul className="grid gap-3">
          {states.map(({ s, n }) => (
            <li key={s} className="grid items-center gap-x-4 gap-y-1 text-sm sm:grid-cols-[9.5rem_6rem_minmax(0,1fr)]">
              <span>
                <StateBadge state={s} />
              </span>
              <span className="text-ink tabular-nums">
                {whole(n)} {n === 1 ? "product" : "products"}
              </span>
              <span className="text-muted">{stateHelp[s]}</span>
            </li>
          ))}
        </ul>
      </Panel>
      {missing.length > 0 && (
        <Panel title="What would make it better">
          <ul className="grid max-w-3xl list-disc gap-1.5 ps-5 text-sm text-ink-soft">
            {missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </Panel>
      )}
      <TableView
        table={{
          id: "tests",
          title: "Tested on the past",
          note: run?.replays?.check ? `The forecast was replayed from ${run.replays.choose + run.replays.check} past weeks, each time knowing only what was known then. The older ${run.replays.choose} chose the method, the newest ${run.replays.check} gave these results.` : undefined,
          empty: "There are too few past weeks to test on. About 7 months of sales are needed; until then the simple average of the last 4 weeks is used.",
          columns: [
            { key: "level", label: "Forecast of", type: "text" },
            { key: "days", label: "Days ahead", type: "int" },
            { key: "method", label: "Method chosen", type: "text" },
            { key: "wape", label: "Off by", type: "pct" },
            { key: "base", label: "Simple average", type: "pct" },
            { key: "mae", label: "Pairs off, on average", type: "decimal" },
            { key: "rmse", label: "RMSE", type: "decimal" },
            { key: "bias", label: "Too high or low", type: "code" },
            { key: "inside", label: "Inside the range", type: "pct" },
          ],
          rows: tests.flatMap(({ level, t }) =>
            t.score.map((s, k) => ({
              key: `${level}${k}`,
              cells: {
                level: LEVEL[level], days: level === "cell" ? 30 : HORIZONS[k], method: level === "cell" ? (run!.share === "blend" ? "Shared out, with the category's sizes" : "Shared out by its own sales") : METHODS[t.method].label,
                wape: t.enough ? pct(s.wape) : null, base: t.enough ? pct(t.base[k].wape) : null, mae: t.enough ? Math.round(s.mae * 10) / 10 : null, rmse: t.enough ? Math.round(s.rmse * 10) / 10 : null,
                bias: !t.enough || s.bias === null ? "Too few sales" : Math.abs(s.bias) < 0.02 ? "Even" : `${Math.round(Math.abs(s.bias) * 100)}% ${s.bias > 0 ? "high" : "low"}`,
                inside: t.enough ? pct(t.inside[k]) : null,
              },
            })),
          ),
        }}
      />
      <Panel title="How to read the test">
        <div className="grid max-w-3xl gap-2 text-sm text-ink-soft">
          <p>
            <strong className="font-semibold text-ink">Off by</strong> adds up the pairs missed, over and under, as a share of the pairs sold (WAPE). 30% means 30 pairs off for every 100 sold. The closer to one size, the higher it gets: single pairs sell by chance.
          </p>
          <p>
            <strong className="font-semibold text-ink">Simple average</strong> is the last 4 weeks repeated. Another method is used only where it beat that on the older weeks.
          </p>
          <p>
            <strong className="font-semibold text-ink">Inside the range</strong> is how often the real sales fell into the likely range shown. The aim is 80%. A test on the past does not promise the same for the future.
          </p>
        </div>
      </Panel>
      {check && (
        <Panel title="An earlier forecast, looked back at">
          <p className="text-sm text-ink-soft">
            For {formatDate(check.from)} to {formatDate(check.to)}, {pairs(check.guess)} were expected ({rangeText(check)}). <strong className="font-semibold text-ink">{pairs(check.real)}</strong> were asked for, {check.real >= Math.floor(check.low) && check.real <= Math.ceil(check.high) ? "inside" : "outside"} the likely range.
          </p>
        </Panel>
      )}
      {run && run.tried.length > 0 && (
        <details className="card group p-5 sm:p-6">
          <summary className="cursor-pointer rounded-md text-base font-bold text-ink focus-visible:outline-2 focus-visible:outline-mint-500">All methods tried</summary>
          <p className="mt-2 text-sm text-muted">Pairs missed as a share of pairs sold, on the older weeks, averaged over 7, 15 and 30 days. The lowest was chosen if it beat the 4-week average by at least 2%.</p>
          <div className="relative mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label="All methods tried">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-xs text-muted">
                  <th scope="col" className="py-2 pe-4 text-start font-medium">
                    Method
                  </th>
                  {(["shop", "branch", "category", "steady", "sparse"] as const).map((l) => (
                    <th key={l} scope="col" className="min-w-24 px-2 py-2 text-end font-medium">
                      {LEVEL[l]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Object.entries(METHODS).map(([m, d]) => (
                  <tr key={m} className="border-b border-line/70 last:border-0">
                    <th scope="row" className="min-w-52 py-2 pe-4 text-start font-normal">
                      <span className="font-semibold text-ink">{d.label}</span>
                      <span className="block text-xs text-muted">
                        {d.kind === "trained" ? "Trained model. " : ""}
                        {d.about}
                      </span>
                    </th>
                    {(["shop", "branch", "category", "steady", "sparse"] as const).map((l) => {
                      const w = run.tried.find((t) => t.level === l && t.method === m)?.wape;
                      const won = run.tests[l]?.method === m;
                      return (
                        <td key={l} className={won ? "px-2 py-2 text-end font-bold text-ink tabular-nums" : "px-2 py-2 text-end text-ink-soft tabular-nums"}>
                          {w === undefined ? "–" : `${pct(w)}%`}
                          {won && <span className="block text-xs font-semibold text-forest-700">Chosen</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
        <Panel title="Ordering" note={manage ? undefined : "Set by the shop owner."}>
          {manage ? (
            <PlanForm slug={slug} leadDays={plan.settings.leadDays} coverDays={plan.settings.coverDays} />
          ) : (
            <p className="text-sm text-ink-soft">
              Usual delivery time {plan.settings.leadDays} days. An order should last {plan.settings.coverDays} days.
            </p>
          )}
        </Panel>
        <Panel title="Special selling days" note="SoleSync knows no festival dates. Enter last year's and this year's dates under the same name; the coming ones are then raised or lowered by what happened in this shop last time, and by nothing if there was no last time.">
          {manage ? (
            <EventsForm
              slug={slug}
              events={[...plan.settings.events].sort((a, b) => b.from.localeCompare(a.from)).map((e) => {
                const f = effects.get(`${e.name}|${e.from}`);
                const effect = e.to < plan.today ? "Past: used to learn from." : !f ? "Counts from the next calculation." : f.ratio === null ? "No earlier dates of this name with enough sales, so nothing is assumed." : `Sales ran at ${Math.round(f.ratio * 100)}% of usual last time.`;
                return { ...e, effect };
              })}
            />
          ) : (
            <p className="text-sm text-ink-soft">{plan.settings.events.length ? plan.settings.events.map((e) => `${e.name}, ${formatDate(e.from)}`).join(". ") : "None entered."}</p>
          )}
        </Panel>
      </div>
      <Panel title="Where the figures come from">
        <div className="grid max-w-3xl gap-2 text-sm text-ink-soft">
          <p>Everything is learnt from this shop&rsquo;s own records and calculated on SoleSync&rsquo;s own server. No other shop&rsquo;s data is used, and nothing is sent to an AI service.</p>
          <p>The forecast is calculated at the first visit of a day, on a daily schedule where one is set up, or with the button above. A forecast tells what is likely, not why, and not what will happen. The decision is yours.</p>
          {run && (
            <p>
              Calculation version {run.engine}, {run.startedAt.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: plan.timeZone })}, {Math.max(0.1, Math.round(run.ms / 100) / 10)} seconds.
            </p>
          )}
        </div>
      </Panel>
    </IntelFrame>
  );
}
function pairsOf(n: number, noun: string) {
  return `${whole(n)} ${n === 1 ? noun : `${noun}s`}`;
}
