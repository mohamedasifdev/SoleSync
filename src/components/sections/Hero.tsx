import { ArrowDown, CheckCircle2, ShieldCheck, Sparkles, TrendingUp, TriangleAlert } from "lucide-react";
import { AuthButton } from "@/components/ui/AuthButton";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { HeroBackdrop } from "@/components/ui/HeroBackdrop";
import { DemoBadge } from "@/components/ui/DemoBadge";
import { ShoeShowcase } from "@/components/showcase/ShoeShowcase";
import { cn } from "@/lib/cn";
import { site } from "@/lib/site";
import { HeroIntro } from "./HeroIntro";

const highlights = ["Stock tracked by size", "Billing that works offline", "Analytics across branches"];

const sizes = [
  { size: "7", units: 14 },
  { size: "8", units: 6 },
  { size: "8.5", units: 2, low: true },
  { size: "9", units: 9 },
  { size: "10", units: 11 },
];

export function Hero() {
  return (
    <section id="home" aria-labelledby="hero-title" className="relative isolate pt-8 pb-20 sm:pt-12 xl:pt-16 xl:pb-24">
      <HeroBackdrop />
      <Container>
        <HeroIntro className="grid items-center gap-12 xl:grid-cols-[1.05fr_1fr] xl:gap-10">
        <div>
          <p data-intro="badge" className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1 text-xs font-semibold text-forest-800 shadow-card">
            <span className="size-1.5 rounded-full bg-mint-500" aria-hidden="true" />
            Built for footwear retailers
          </p>
          <h1
            id="hero-title"
            data-intro="title"
            className="mt-6 max-w-[680px] text-4xl font-bold tracking-tight text-ink sm:text-5xl xl:text-6xl"
          >
            <span className="block">Every pair, every size.</span>{" "}
            <span className="block text-forest-600">Perfectly synced.</span>
          </h1>
          <p data-intro="fade" className="mt-6 max-w-[680px] text-lg text-muted">
            SoleSync brings billing, size-wise inventory, branch analytics and AI insights into one
            workspace. Know what sells, what to reorder and what is sitting on the shelf.
          </p>

          <div data-intro="fade" className="mt-8 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
            <AuthButton action="signup" size="lg" label={site.offer.cta} className="w-full sm:w-auto" />
            <ButtonLink href="#features" variant="ghost" size="lg" className="w-full sm:w-auto">
              Explore features
              <ArrowDown className="size-4" aria-hidden="true" />
            </ButtonLink>
          </div>
          <p data-intro="fade" className="mt-3 flex items-center gap-2 text-sm text-muted">
            <ShieldCheck className="size-4 text-mint-600" aria-hidden="true" />
            {site.offer.assurance}
          </p>

          <ul data-intro="fade" className="mt-8 flex flex-wrap gap-x-6 gap-y-2">
            {highlights.map((item) => (
              <li key={item} className="flex items-center gap-2 text-sm font-medium text-ink-soft">
                <CheckCircle2 className="size-4 text-mint-600" aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>
        </div>

        <div className="mx-auto w-full max-w-xl xl:max-w-none">
          <HeroVisual />
        </div>
        </HeroIntro>
      </Container>
    </section>
  );
}

function HeroVisual() {
  return (
    <div className="relative">
      {/* Product spotlight */}
      <div
        data-intro="stage"
        className="relative overflow-hidden rounded-4xl bg-linear-to-br from-forest-900 via-forest-700 to-mint-500 pb-20 shadow-lift sm:pb-28"
      >
        <div className="dot-grid pointer-events-none absolute inset-y-0 end-0 w-1/2 opacity-30 invert" aria-hidden="true" />
        <div className="relative z-10 flex items-start justify-between gap-4 px-6 pt-6 sm:px-8 sm:pt-8">
          <div>
            <p className="text-xs font-medium text-mint-100/80">Men&apos;s running · SKU VB-208</p>
            <p className="mt-1 text-xl font-bold text-white sm:text-2xl">Velocity Boost 2.0</p>
          </div>
          <div className="rounded-2xl bg-white/15 px-3 py-2 text-end ring-1 ring-white/20 backdrop-blur-sm">
            <p className="text-xs font-medium text-mint-100/80">MRP</p>
            <p className="text-base font-bold text-white">₹1,499</p>
          </div>
        </div>
        <div data-intro="product">
          <ShoeShowcase preload className="mt-2 h-60 sm:h-80" />
        </div>
      </div>

      {/* Data cards overlapping the spotlight */}
      <div className="relative -mt-16 grid gap-3 px-3 sm:-mt-24 sm:grid-cols-[1.25fr_1fr] sm:gap-4 sm:px-5">
        <div data-intro="card" className="glass flex flex-col justify-between gap-3 p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-ink">Stock by size</p>
            <DemoBadge />
          </div>
          <ul className="grid grid-cols-5 gap-1.5">
            {sizes.map((s) => (
              <li
                key={s.size}
                className={cn(
                  "flex flex-col items-center rounded-xl py-2 ring-1",
                  s.low
                    ? "bg-forest-900/90 text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.25)] ring-forest-900/40"
                    : "bg-white/45 text-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.9)] ring-white/70",
                )}
              >
                <span className="text-sm font-semibold">{s.size}</span>
                <span className={cn("text-xs", s.low ? "text-mint-300" : "text-ink-soft")}>{s.units} prs</span>
              </li>
            ))}
          </ul>
          <p className="flex items-center gap-1 text-xs font-semibold text-warning">
            <TriangleAlert className="size-3.5" aria-hidden="true" />
            Low stock: UK 8.5, 2 pairs left
          </p>
        </div>

        <div data-intro="card" className="glass flex flex-col justify-between gap-3 p-4 sm:p-5">
          <div>
            <p className="text-xs font-medium text-ink-soft">Today&apos;s sales</p>
            <p className="mt-1 text-2xl font-bold tracking-tight text-ink">₹64,300</p>
            <p className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-forest-700">
              <TrendingUp className="size-3.5" aria-hidden="true" />
              +14% vs last Sunday
            </p>
          </div>
          <div className="flex items-start gap-2 rounded-xl bg-white/45 p-2.5 shadow-[inset_0_1px_0_rgb(255_255_255/0.9)] ring-1 ring-white/70">
            <Sparkles className="mt-0.5 size-4 shrink-0 text-forest-700" aria-hidden="true" />
            <p className="text-xs text-ink-soft">
              <span className="font-semibold text-ink">Reorder 12 pairs</span> of UK 8.5 before Friday.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
