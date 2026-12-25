import { Archive, ChartSpline, PackagePlus, Ruler, type LucideIcon } from "lucide-react";
import { Container, Section } from "@/components/ui/Container";
import PixelCard from "@/components/ui/PixelCard";
import { Reveal } from "@/components/ui/Reveal";
import { SectionHeading } from "@/components/ui/SectionHeading";

type Capability = { icon: LucideIcon; title: string; description: string; sample: string };

const capabilities: Capability[] = [
  {
    icon: ChartSpline,
    title: "Demand forecasting",
    description: "Predicts what will sell next week and next season from your own sales history and seasonality.",
    sample: "Running shoes demand expected +18% over the next 14 days.",
  },
  {
    icon: PackagePlus,
    title: "Smart restock recommendations",
    description: "Tells you exactly which article, size and quantity to reorder, and by when.",
    sample: "Reorder 12 pairs of Velocity Boost 2.0, UK 8.5, by Friday.",
  },
  {
    icon: Archive,
    title: "Dead stock detection",
    description: "Flags slow movers early so you can discount, transfer or bundle them before they age.",
    sample: "Formal Oxford, UK 6: no sale in 74 days. Move to Indiranagar.",
  },
  {
    icon: Ruler,
    title: "Size-wise sales analysis",
    description: "Reveals your real size curve per category, so every order matches how your customers buy.",
    sample: "UK 8 and 9 make up 46% of men’s running sales.",
  },
];

export function AIIntelligence() {
  return (
    <Section id="ai-intelligence" aria-labelledby="ai-title" className="bg-forest-950">
      <Container>
        <SectionHeading
          id="ai-title"
          tone="dark"
          eyebrow="AI intelligence"
          title="Decisions backed by your own sales data"
          description="SoleSync studies your sales, sizes and seasons, then turns them into clear, actionable recommendations, not more dashboards to interpret."
        />

        <ul className="mt-12 grid gap-4 md:grid-cols-2">
          {capabilities.map((c, i) => {
            const Icon = c.icon;
            return (
              <li key={c.title}>
                <Reveal delay={(i % 2) * 0.06} className="h-full">
                  <PixelCard
                    origin="pointer"
                    opacity={0.55}
                    fade={0.7}
                    glow={0.6}
                    introDelay={300 + i * 120}
                    className="card-hover group flex h-full flex-col rounded-3xl bg-forest-900 p-6 ring-1 ring-white/10 hover:ring-mint-400/40"
                  >
                    <div className="flex items-center gap-4">
                      <div className="icon-tilt flex size-12 shrink-0 items-center justify-center rounded-2xl bg-mint-400 text-forest-950">
                        <Icon className="size-5" aria-hidden="true" />
                      </div>
                      <h3 className="text-lg font-bold text-white">{c.title}</h3>
                    </div>
                    <p className="mt-4 leading-relaxed text-mint-100/75">{c.description}</p>
                    <div className="mt-auto pt-6">
                      <div className="rounded-2xl bg-white/5 p-4 ring-1 ring-white/10">
                        <p className="text-xs font-semibold tracking-wide text-mint-400 uppercase">
                          Example insight (demo)
                        </p>
                        <p className="mt-1 text-sm text-white">{c.sample}</p>
                      </div>
                    </div>
                  </PixelCard>
                </Reveal>
              </li>
            );
          })}
        </ul>
      </Container>
    </Section>
  );
}
