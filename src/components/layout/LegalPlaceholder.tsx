import { ArrowLeft } from "lucide-react";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { Logo } from "@/components/ui/Logo";
import { site } from "@/lib/site";

/** Temporary page shown until the final legal documents are published. */
export function LegalPlaceholder({ title }: { title: string }) {
  return (
    <main id="main" className="flex min-h-dvh items-center py-20">
      <Container className="max-w-2xl">
        <div className="card p-8 sm:p-12">
          <Logo />
          <h1 className="mt-8 text-3xl font-bold tracking-tight text-ink">{title}</h1>
          <p className="mt-4 leading-relaxed text-muted">
            Our {title.toLowerCase()} will be published here before SoleSync opens to customers. For
            any questions in the meantime, contact us at{" "}
            <a href={`mailto:${site.contactEmail}`} className="font-semibold text-forest-700 underline underline-offset-4">
              {site.contactEmail}
            </a>
            .
          </p>
          <ButtonLink href="/" variant="secondary" className="mt-8">
            <ArrowLeft className="size-4" aria-hidden="true" />
            Back to home
          </ButtonLink>
        </div>
      </Container>
    </main>
  );
}
