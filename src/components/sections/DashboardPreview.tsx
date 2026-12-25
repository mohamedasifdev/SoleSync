"use client";

import {
  BarChart3,
  Boxes,
  LayoutDashboard,
  ReceiptText,
  Settings,
  Sparkles,
  Store,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { useInView } from "framer-motion";
import dynamic from "next/dynamic";
import { useRef, useState, type ReactNode } from "react";
import { RevenueChart } from "@/components/dashboard/RevenueChart";
import { SizeInventoryChart } from "@/components/dashboard/SizeInventoryChart";
import { Container, Section } from "@/components/ui/Container";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { LogoMark } from "@/components/ui/Logo";
import { Reveal } from "@/components/ui/Reveal";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { cn } from "@/lib/cn";
import {
  inventoryProducts,
  kpisByRange,
  lowStockAlerts,
  restockSuggestions,
  revenueByRange,
  topProducts,
  type RangeKey,
} from "@/lib/demo-data";

// Decorative and WebGL only, so it is loaded when the section comes into view.
const LaserFlow = dynamic(() => import("@/components/ui/LaserFlow"), { ssr: false });

const ranges: { key: RangeKey; label: string }[] = [
  { key: "7d", label: "7 days" },
  { key: "30d", label: "30 days" },
];

const sidebar: { icon: LucideIcon; label: string }[] = [
  { icon: LayoutDashboard, label: "Overview" },
  { icon: ReceiptText, label: "Billing" },
  { icon: Boxes, label: "Inventory" },
  { icon: BarChart3, label: "Reports" },
  { icon: Sparkles, label: "AI Insights" },
  { icon: Settings, label: "Settings" },
];

export function DashboardPreview() {
  const [range, setRange] = useState<RangeKey>("7d");
  const screen = useRef<HTMLDivElement>(null);
  const lit = useInView(screen, { once: true, margin: "0px 0px -20% 0px" });

  return (
    <Section id="dashboard-preview" aria-labelledby="preview-title" className="relative isolate overflow-hidden bg-forest-950">
      <Container>
        <SectionHeading
          id="preview-title"
          tone="dark"
          eyebrow="Inside SoleSync"
          title="Your whole store on one screen"
          description="A live, interactive preview. Switch the date range, pick a product, or hover the chart. All figures shown are demonstration data."
        />

        <div className="relative mt-36 xl:mt-20">
          {/* The beam lands on the top edge of the screen below. On narrow pages it starts under the
              text; on wide ones it comes from the top of the section, to the right of the text. */}
          <div
            aria-hidden="true"
            className="absolute -top-36 left-1/2 -z-10 h-[30rem] w-screen max-w-[100rem] -translate-x-1/2 mask-t-from-75% mask-b-from-75% 2xl:mask-x-from-90% xl:-top-[26rem] xl:h-[46rem] xl:mask-t-from-100%"
          >
            {lit && <LaserFlow surfaceRef={screen} beamPosition={0.8} intensity={0.75} beamWidth={0.9} flare={0.9} spread={1.1} spill={0.6} fog={0.3} dust={1.2} speed={1} dpr={1.5} />}
          </div>

          <Reveal ref={screen} className="overflow-hidden rounded-3xl bg-white shadow-lift">
            <div className="flex">
              {/* Sidebar */}
              <aside className="hidden w-52 shrink-0 flex-col bg-forest-900 p-4 lg:flex" aria-label="Preview navigation">
                <div className="flex items-center gap-2 px-2 py-1">
                  <LogoMark light className="h-6" />
                  <span className="font-bold text-white">
                    Sole<span className="text-sync">Sync</span>
                  </span>
                </div>
                <ul className="mt-6 space-y-1">
                  {sidebar.map(({ icon: Icon, label }, i) => (
                    <li key={label}>
                      <span
                        className={cn(
                          "flex items-center gap-3 rounded-xl px-3 py-2 text-sm",
                          i === 0 ? "bg-mint-400 font-semibold text-forest-950" : "text-mint-100/70",
                        )}
                      >
                        <Icon className="size-4" aria-hidden="true" />
                        {label}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="mt-auto rounded-2xl bg-white/10 p-3 text-xs text-mint-100/80">
                  <p className="font-semibold text-white">Stride Footwear</p>
                  <p className="mt-0.5">Sample shop · 2 branches</p>
                </div>
              </aside>

              {/* Main */}
              <div className="min-w-0 flex-1 bg-mint-50/60 p-4 sm:p-6">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-3">
                    <div>
                      <p className="text-lg font-bold whitespace-nowrap text-ink">Store overview</p>
                      <p className="flex items-center gap-1 text-xs text-muted">
                        <Store className="size-3.5" aria-hidden="true" /> All branches
                      </p>
                    </div>
                    <DemoBadge />
                  </div>
                  <div role="radiogroup" aria-label="Date range" className="inline-flex self-start rounded-full bg-white p-1 ring-1 ring-line">
                    {ranges.map((r) => (
                      <button
                        key={r.key}
                        type="button"
                        role="radio"
                        aria-checked={range === r.key}
                        onClick={() => setRange(r.key)}
                        className={cn(
                          "rounded-full px-4 py-1 text-xs font-semibold whitespace-nowrap transition-[background-color,color,scale] active:scale-96",
                          range === r.key ? "bg-forest-900 text-white" : "text-ink-soft hover:text-forest-900",
                        )}
                      >
                        Last {r.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* KPIs */}
                <dl className="mt-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
                  {kpisByRange[range].map((kpi) => (
                    <div key={kpi.label} className="rounded-2xl bg-white p-4 ring-1 ring-line">
                      <dt className="text-xs font-medium text-muted">{kpi.label}</dt>
                      <dd className="mt-1 text-xl font-bold tracking-tight text-ink tabular-nums sm:text-2xl">
                        {kpi.value}
                      </dd>
                      <dd
                        className={cn(
                          "mt-1 inline-flex items-center gap-1 text-xs font-semibold",
                          kpi.positive ? "text-mint-600" : "text-critical",
                        )}
                      >
                        {kpi.positive ? (
                          <TrendingUp className="size-3.5" aria-hidden="true" />
                        ) : (
                          <TrendingDown className="size-3.5" aria-hidden="true" />
                        )}
                        {kpi.change}
                        <span className="font-normal text-muted">vs prior</span>
                      </dd>
                    </div>
                  ))}
                </dl>

                <div className="mt-3 grid gap-3 lg:grid-cols-3">
                  <Panel title="Revenue" className="lg:col-span-2" meta={range === "7d" ? "Daily" : "Weekly"}>
                    <RevenueChart
                      data={revenueByRange[range]}
                      caption={`Demo revenue, last ${range === "7d" ? "7 days by day" : "30 days by week"}`}
                    />
                  </Panel>

                  <Panel title="Top-selling products" meta="Pairs">
                    <ol className="space-y-3">
                      {topProducts.map((p, i) => (
                        <li key={p.name} className="flex items-center gap-3">
                          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-mint-100 text-xs font-bold text-forest-800">
                            {i + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-ink">{p.name}</p>
                            <p className="text-xs text-muted">{p.revenue}</p>
                          </div>
                          <span className="text-sm font-bold text-ink tabular-nums">{p.pairs}</span>
                        </li>
                      ))}
                    </ol>
                  </Panel>

                  <Panel title="Size-wise inventory" className="lg:col-span-2" meta="MG Road">
                    <SizeInventoryChart products={inventoryProducts} />
                  </Panel>

                  <div className="grid gap-3">
                    <Panel title="Low-stock alerts" meta={`${lowStockAlerts.length} items`}>
                      <ul className="space-y-2">
                        {lowStockAlerts.map((a) => (
                          <li key={`${a.product}-${a.size}`} className="flex items-start gap-2">
                            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold text-ink">{a.product}</p>
                              <p className="text-xs text-muted">
                                {a.size} · {a.branch}
                              </p>
                            </div>
                            <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning">
                              {a.units} left
                            </span>
                          </li>
                        ))}
                      </ul>
                    </Panel>

                    <div className="rounded-2xl bg-forest-900 p-4 text-white">
                      <div className="flex items-center gap-2">
                        <Sparkles className="size-4 text-mint-400" aria-hidden="true" />
                        <h3 className="text-sm font-semibold">AI restock suggestions</h3>
                      </div>
                      <ul className="mt-3 space-y-3">
                        {restockSuggestions.map((s) => (
                          <li key={`${s.product}-${s.size}`} className="rounded-xl bg-white/10 p-3">
                            <p className="text-sm font-semibold">
                              +{s.quantity} pairs · {s.product} {s.size}
                            </p>
                            <p className="mt-1 text-xs leading-snug text-mint-100/75">{s.reason}</p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </Reveal>
        </div>
      </Container>
    </Section>
  );
}

function Panel({
  title,
  meta,
  className,
  children,
}: {
  title: string;
  meta?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn("min-w-0 rounded-2xl bg-white p-4 ring-1 ring-line sm:p-4", className)}>
      <div className="mb-4 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        {meta && <span className="text-xs text-muted">{meta}</span>}
      </div>
      {children}
    </section>
  );
}
