import Link from "next/link";
import type { ReactNode } from "react";
import { navLinks, site } from "@/lib/site";
import { Container } from "@/components/ui/Container";
import { Logo } from "@/components/ui/Logo";
import { BackToTop, HalftoneWordmark } from "./HalftoneWordmark";

const featureLinks = [
  "Smart Billing & POS",
  "Size-wise Inventory",
  "Multi-Branch",
  "Sales Analytics",
  "AI Intelligence",
  "SoleScan",
];

// Small tracked type with an underline that draws in on hover.
const linkClass =
  "text-mint-100/75 bg-[linear-gradient(currentColor,currentColor)] bg-no-repeat bg-[length:0%_1px] bg-[position:0_100%] transition-[color,background-size] duration-300 hover:bg-[length:100%_1px] hover:text-white";

async function CopyrightYear() {
  "use cache";
  return <>{new Date().getFullYear()}</>;
}

export function Footer() {
  return (
    <HalftoneWordmark id="contact" wordmark="solesync">
      <Container className="pt-12 sm:pt-16">
        <div className="grid grid-cols-2 gap-x-6 gap-y-10 text-xs leading-7 font-medium tracking-[0.12em] uppercase sm:tracking-[0.16em] lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div className="col-span-2 max-w-xs normal-case tracking-normal lg:col-span-1">
            <Logo inverted />
            <p className="mt-4 text-sm leading-relaxed text-mint-100/70">
              Retail intelligence for footwear stores. {site.tagline}
            </p>
          </div>

          <FooterColumn title="Explore">
            {navLinks.slice(0, 5).map((link) => (
              <li key={link.href}>
                <Link href={link.href} className={linkClass}>
                  {link.label}
                </Link>
              </li>
            ))}
          </FooterColumn>

          <FooterColumn title="Features">
            {featureLinks.map((label) => (
              <li key={label}>
                <Link href="#features" className={linkClass}>
                  {label}
                </Link>
              </li>
            ))}
          </FooterColumn>

          <FooterColumn title="Contact" className="col-span-2 sm:col-span-1">
            <li>
              <a href={`mailto:${site.contactEmail}`} className={`${linkClass} normal-case tracking-normal text-sm`}>
                {site.contactEmail}
              </a>
            </li>
            <li>
              <Link href="/privacy" className={linkClass}>
                Privacy Policy
              </Link>
            </li>
            <li>
              <Link href="/terms" className={linkClass}>
                Terms and Conditions
              </Link>
            </li>
          </FooterColumn>
        </div>

        <div className="mt-12 flex flex-col gap-3 border-t border-white/10 pt-4 text-xs font-medium tracking-[0.16em] text-mint-100/60 uppercase sm:flex-row sm:items-center sm:justify-between">
          <p>
            © <CopyrightYear /> SoleSync. All rights reserved.
          </p>
          <BackToTop className={`${linkClass} cursor-pointer self-start uppercase sm:self-auto`} />
        </div>
      </Container>
    </HalftoneWordmark>
  );
}

function FooterColumn({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <nav aria-label={title} className={className}>
      <h3 className="text-mint-400/80">{title}</h3>
      <ul className="mt-2">{children}</ul>
    </nav>
  );
}
