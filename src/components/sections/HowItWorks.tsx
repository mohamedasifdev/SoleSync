import { Boxes, ImageUp, Lightbulb, Store, UserPlus, type LucideIcon } from "lucide-react";
import { Container, Section } from "@/components/ui/Container";
import { Reveal } from "@/components/ui/Reveal";
import { SectionHeading } from "@/components/ui/SectionHeading";

type Step = { icon: LucideIcon; title: string; description: string };

const steps: Step[] = [
  { icon: UserPlus, title: "Create an account", description: "Sign up in under a minute with your email or Google account." },
  { icon: Store, title: "Register your shop", description: "Add your store details, GST number and branches." },
  { icon: ImageUp, title: "Make it yours", description: "Upload your logo and customise your workspace and invoices." },
  { icon: Boxes, title: "Manage the floor", description: "Add products by size, track inventory and start billing." },
  { icon: Lightbulb, title: "Get insights", description: "Receive daily recommendations from SoleSync AI on what to stock." },
];

export function HowItWorks() {
  return (
    <Section
      id="how-it-works"
      aria-labelledby="how-title"
      className="relative bg-linear-to-b from-canvas-deep/70 via-mint-100/80 to-canvas"
    >
      <Container>
        <SectionHeading
          id="how-title"
          eyebrow="How it works"
          title="From first login to first insight in five steps"
          description="No complex setup or consultants. Your store is ready to bill on day one."
        />

        <ol className="relative mt-12 grid gap-4 md:grid-cols-5 md:gap-4">
          {/* connector line on desktop */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-[3.25rem] right-[10%] left-[10%] hidden border-t-2 border-dashed border-mint-300 md:block"
          />
          {steps.map((step, i) => {
            const Icon = step.icon;
            return (
              <li key={step.title} className="relative">
                <Reveal
                  delay={i * 0.06}
                  data-spotlight=""
                  className="card card-hover group flex h-full gap-4 p-4 md:flex-col md:items-center md:px-4 md:py-6 md:text-center"
                >
                  <div className="icon-tilt relative flex size-14 shrink-0 items-center justify-center rounded-2xl bg-forest-900 text-mint-400 ring-4 ring-mint-100">
                    <Icon className="size-5" aria-hidden="true" />
                    <span className="absolute -top-2 -end-2 flex size-6 items-center justify-center rounded-full bg-mint-400 text-xs font-bold text-forest-950">
                      {i + 1}
                    </span>
                  </div>
                  <div className="md:mt-4">
                    <h3 className="font-bold text-ink">{step.title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-muted">{step.description}</p>
                  </div>
                </Reveal>
              </li>
            );
          })}
        </ol>
      </Container>
    </Section>
  );
}
