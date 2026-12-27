import type { Metadata } from "next";
import { CheckCircle2, TriangleAlert } from "lucide-react";
import { AssistantSettingsForm } from "@/components/assistant/SettingsForm";
import { UsageFigures } from "@/components/assistant/usage";
import { PageHeader } from "@/components/inventory/layout";
import { Shell } from "@/components/purchases/Shell";
import { ReportChart } from "@/components/reports/charts";
import { assistantState } from "@/lib/ai/access";
import { aiProvider } from "@/lib/ai/provider";
import { shopUsage } from "@/lib/ai/usage";
import { shopTimeZone } from "@/lib/dashboard/data";
import { formatDate, todayIn } from "@/lib/purchases/constants";
import { requireWorkspace } from "@/lib/rbac/context";
import { isRole, ROLE_LABELS } from "@/lib/rbac/permissions";

export const metadata: Metadata = { title: "AI assistant settings", robots: { index: false } };

export default function Page(props: PageProps<"/w/[slug]/assistant/settings">) {
  return (
    <Shell>
      <Settings {...props} />
    </Shell>
  );
}

async function Settings({ params }: PageProps<"/w/[slug]/assistant/settings">) {
  const { slug } = await params;
  const { ctx } = await requireWorkspace(slug, "ai.manage");
  const today = todayIn(await shopTimeZone(ctx));
  const [{ settings }, usage] = await Promise.all([assistantState(ctx), shopUsage(ctx, today)]);
  const provider = aiProvider();
  return (
    <>
      <PageHeader title="Assistant settings" description="Who may ask, how much, and what it used this month." back={{ href: `/w/${ctx.shop.slug}/assistant`, label: "AI assistant" }} />
      <div className="mt-6 grid items-start gap-5 xl:grid-cols-2">
        <div className="grid gap-5">
          <AssistantSettingsForm key={JSON.stringify(settings)} slug={ctx.shop.slug} initial={settings} company={provider?.company ?? ""} />
          <section aria-labelledby="service" className="card p-5 text-sm sm:p-6">
            <h2 id="service" className="text-base font-bold text-ink">
              AI service
            </h2>
            {provider ? (
              <p className="mt-2 flex items-start gap-2 text-ink-soft">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-forest-700" aria-hidden="true" />
                <span>
                  {provider.company}, model {provider.model}. A key is set on the server; it is never shown here.{provider.free && " Free plan: all shops of this installation share a daily allowance, which starts again at 5:30 am India time."}
                </span>
              </p>
            ) : (
              <p className="mt-2 flex items-start gap-2 text-ink-soft">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
                <span>Not connected. The person who runs SoleSync adds the key on the server; it cannot be entered here.</span>
              </p>
            )}
          </section>
        </div>
        <section aria-labelledby="usage" className="grid min-w-0 gap-5">
          <h2 id="usage" className="text-lg font-bold text-ink">
            Used since {formatDate(`${today.slice(0, 7)}-01`)}
          </h2>
          <UsageFigures u={usage.total} free={Boolean(provider?.free)} />
          {usage.total.questions > 0 && (
            <>
              <ReportChart chart={{ id: "days", kind: "columns", type: "int", title: "Questions by day", labels: usage.days.map((d) => formatDate(d.date)), ticks: usage.days.map((d) => String(Number(d.date.slice(8)))), series: [{ name: "Questions", values: usage.days.map((d) => d.questions) }] }} />
              <section aria-labelledby="roles" className="card p-5 text-sm sm:p-6">
                <h3 id="roles" className="font-bold text-ink">
                  By role
                </h3>
                <ul className="mt-2 grid gap-1.5">
                  {usage.roles.map((r) => (
                    <li key={r.role} className="flex justify-between gap-4 text-ink-soft">
                      <span>
                        {isRole(r.role) ? ROLE_LABELS[r.role] : r.role}, {r.people} {r.people === 1 ? "person" : "people"}
                      </span>
                      <span className="font-semibold text-ink tabular-nums">{r.questions.toLocaleString("en-IN")}</span>
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}
        </section>
      </div>
    </>
  );
}
