import {
  BarChart3,
  Building2,
  Footprints,
  Palette,
  ReceiptText,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import { Container, Section } from "@/components/ui/Container";
import { Reveal } from "@/components/ui/Reveal";
import { SectionHeading } from "@/components/ui/SectionHeading";

type Feature = { icon: LucideIcon; title: string; description: string; points: string[] };

const features: Feature[] = [
  {
    icon: ReceiptText,
    title: "Smart Billing & POS",
    description: "Bill a customer in seconds with size and colour already attached to every line item.",
    points: ["GST invoices in one tap", "Exchanges and returns by size"],
  },
  {
    icon: Footprints,
    title: "Size-wise Inventory",
    description: "Track every article down to the exact size and colour, not just the total count.",
    points: ["A size grid for every article", "Alerts when a size runs low"],
  },
  {
    icon: Building2,
    title: "Multi-Branch Management",
    description: "Run all your outlets from one account and see stock and sales for each branch.",
    points: ["Permissions for each branch", "Stock transfers between branches"],
  },
  {
    icon: BarChart3,
    title: "Sales & Profit Analytics",
    description: "Understand margins by brand, category, size and staff member at a glance.",
    points: ["Daily and monthly reports", "Profit per pair sold"],
  },
  {
    icon: Palette,
    title: "Custom Shop Branding",
    description: "Your logo and colours on invoices, receipts and your team’s workspace.",
    points: ["Branded invoices", "Personalised workspace"],
  },
  {
    icon: WifiOff,
    title: "Offline Billing",
    description: "Keep billing when the internet drops. SoleSync syncs everything once you are back online.",
    points: ["No missed sales", "Automatic background sync"],
  },
];

export function Features() {
  return (
    <Section id="features" aria-labelledby="features-title">
      <Container>
        <SectionHeading
          id="features-title"
          eyebrow="Core features"
          title="Everything a footwear store runs on, in one place"
          description="Generic POS software counts boxes. SoleSync understands sizes, pairs and seasons, so your numbers match what is really on the shelf."
        />

        <ul className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((feature, i) => (
            <li key={feature.title}>
              <Reveal delay={(i % 3) * 0.06} className="h-full">
                <FeatureCard feature={feature} />
              </Reveal>
            </li>
          ))}
        </ul>
      </Container>
    </Section>
  );
}

function FeatureCard({ feature }: { feature: Feature }) {
  const Icon = feature.icon;
  return (
    <article className="card group h-full p-6 transition-shadow duration-300 hover:shadow-lift sm:p-6">
      <div className="flex size-12 items-center justify-center rounded-2xl bg-forest-900 text-mint-400">
        <Icon className="size-5" aria-hidden="true" />
      </div>
      <h3 className="mt-4 text-lg font-bold text-ink">{feature.title}</h3>
      <p className="mt-2 text-base leading-relaxed text-muted">{feature.description}</p>
      <ul className="mt-4 flex flex-wrap gap-2">
        {feature.points.map((point) => (
          <li key={point} className="rounded-full bg-mint-50 px-3 py-1 text-xs font-medium text-forest-800 ring-1 ring-mint-200">
            {point}
          </li>
        ))}
      </ul>
    </article>
  );
}
