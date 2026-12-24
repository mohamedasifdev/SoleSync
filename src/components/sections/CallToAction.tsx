import { CheckCircle2 } from "lucide-react";
import { AuthButton } from "@/components/ui/AuthButton";
import { ButtonLink } from "@/components/ui/Button";
import { Container, Section } from "@/components/ui/Container";
import { Reveal } from "@/components/ui/Reveal";
import { SplitHeading } from "@/components/ui/SplitHeading";
import { ShoeShowcase } from "@/components/showcase/ShoeShowcase";
import { site } from "@/lib/site";

const assurances = ["Quick to set up", "Works offline", "Your data stays yours"];

export function CallToAction() {
  return (
    <Section aria-labelledby="cta-title">
      <Container>
        <Reveal className="relative overflow-hidden rounded-4xl bg-forest-900 px-6 py-12 sm:px-12 lg:px-16 lg:py-16">
          <div className="dot-grid pointer-events-none absolute inset-0 opacity-30 invert" aria-hidden="true" />
          <div className="relative grid items-center gap-10 lg:grid-cols-[1.3fr_1fr]">
            <div>
              <SplitHeading id="cta-title" className="text-3xl font-bold tracking-tight text-white sm:text-4xl">
                Ready to run your footwear store smarter?
              </SplitHeading>
              <p className="mt-4 max-w-xl text-lg leading-relaxed text-mint-100/80">
                Bring billing, size-wise stock and branch analytics into one place. {site.tagline}
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <AuthButton action="signup" variant="light" size="lg" label={site.offer.cta} />
                <ButtonLink
                  href={`mailto:${site.contactEmail}`}
                  size="lg"
                  className="bg-transparent text-white ring-1 ring-white/30 hover:bg-white/10"
                >
                  Talk to us
                </ButtonLink>
              </div>
              <p className="mt-3 text-sm text-mint-100/80">{site.offer.assurance}</p>
              <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2">
                {assurances.map((item) => (
                  <li key={item} className="flex items-center gap-2 text-sm text-mint-100/85">
                    <CheckCircle2 className="size-4 text-mint-400" aria-hidden="true" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
            <div className="hidden lg:block" aria-hidden="true">
              <ShoeShowcase className="h-72" sizes="420px" />
            </div>
          </div>
        </Reveal>
      </Container>
    </Section>
  );
}
