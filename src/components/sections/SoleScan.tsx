import {
  ArrowRight,
  ClipboardCheck,
  PackageSearch,
  QrCode,
  ScanBarcode,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { Container, Section } from "@/components/ui/Container";
import { Reveal } from "@/components/ui/Reveal";
import { SplitHeading } from "@/components/ui/SplitHeading";
import { SoleScanVisual } from "@/components/showcase/SoleScanVisual";

type Capability = { icon: LucideIcon; title: string; description: string };

const capabilities: Capability[] = [
  { icon: PackageSearch, title: "Quick product identification", description: "See article, size, colour and price the moment a box is scanned." },
  { icon: QrCode, title: "Barcode & QR scanning", description: "Reads standard 1D barcodes and SoleSync QR labels." },
  { icon: Zap, title: "Fast billing", description: "Scanned items drop straight into the open bill at the counter." },
  { icon: ScanBarcode, title: "Stock entry", description: "Receive new shipments box by box without typing a single SKU." },
  { icon: ClipboardCheck, title: "Inventory verification", description: "Run shelf audits and match physical stock to system counts." },
];

const specs = ["ESP32-based", "Wireless Wi-Fi link", "1D barcodes + QR", "Pairs with SoleSync"];

const flow = ["Scan the box", "SoleSync identifies it", "Bill or update stock"];

export function SoleScan() {
  return (
    <Section id="solescan" aria-labelledby="solescan-title">
      <Container className="grid items-center gap-12 lg:grid-cols-2 lg:gap-16">
        <Reveal className="order-2 lg:order-1">
          <div className="card relative overflow-hidden p-8 sm:p-10">
            <div className="dot-grid pointer-events-none absolute inset-0 opacity-60" aria-hidden="true" />
            <span className="relative inline-flex items-center gap-2 rounded-full bg-mint-100 px-3 py-1 text-xs font-semibold text-forest-800">
              <span className="size-1.5 rounded-full bg-mint-500" aria-hidden="true" />
              Concept design, in development
            </span>
            <SoleScanVisual />
            <ul className="relative mt-4 flex flex-wrap justify-center gap-2">
              {specs.map((s) => (
                <li key={s} className="rounded-full bg-white px-3 py-1 text-xs font-medium text-ink-soft ring-1 ring-line">
                  {s}
                </li>
              ))}
            </ul>
          </div>
        </Reveal>

        <div className="order-1 lg:order-2">
          <Reveal>
            <p className="text-sm font-semibold tracking-wide text-mint-600 uppercase">SoleScan IoT</p>
            <SplitHeading id="solescan-title" className="mt-3 text-3xl font-bold tracking-tight text-ink sm:text-4xl">
              Scan a box. Everything else is synced.
            </SplitHeading>
            <p className="mt-4 text-lg leading-relaxed text-muted">
              SoleScan is our proposed ESP32-based wireless QR and barcode scanner, designed to work
              natively with SoleSync at the counter and in the stockroom.
            </p>

            <ol className="mt-6 flex flex-wrap items-center gap-2 text-sm font-semibold text-forest-800">
              {flow.map((step, i) => (
                <li key={step} className="flex items-center gap-2">
                  <span className="rounded-full bg-white px-3 py-1 shadow-card">{step}</span>
                  {i < flow.length - 1 && <ArrowRight className="size-4 text-mint-600" aria-hidden="true" />}
                </li>
              ))}
            </ol>
          </Reveal>

          <ul className="mt-8 grid gap-3 sm:grid-cols-2">
            {capabilities.map((c, i) => {
              const Icon = c.icon;
              return (
                <li key={c.title} className={i === capabilities.length - 1 ? "sm:col-span-2" : undefined}>
                  <Reveal delay={i * 0.05} data-spotlight="" className="card-hover group flex h-full gap-3 rounded-2xl bg-white p-4 ring-1 ring-line hover:ring-mint-300">
                    <div className="icon-tilt flex size-10 shrink-0 items-center justify-center rounded-xl bg-forest-900 text-mint-400">
                      <Icon className="size-4.5" aria-hidden="true" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-ink">{c.title}</h3>
                      <p className="mt-1 text-sm leading-snug text-muted">{c.description}</p>
                    </div>
                  </Reveal>
                </li>
              );
            })}
          </ul>
        </div>
      </Container>
    </Section>
  );
}
