import type { Metadata } from "next";
import { Noto_Sans_Tamil } from "next/font/google";
import { connection } from "next/server";
import { Ban, CircleCheck, Clock3, LinkIcon, Undo2 } from "lucide-react";
import { Suspense, type ReactNode } from "react";
import { PublicActions } from "@/components/receipts/PublicActions";
import { cn } from "@/lib/cn";
import { amount, type DocRow, type ReceiptDoc } from "@/lib/receipts/model";
import { openPublicReceipt } from "@/lib/receipts/public";
import { shopInitials } from "@/lib/shop/branding";
import { LoadingPanel } from "@/components/ui/LatticeLoader";

/**
 * A customer's own bill, opened with the link from their receipt, WhatsApp or
 * email. No login: the link is the key. Nothing here names the shop's staff,
 * costs or internal ids, and the title says nothing about the bill.
 */
export const metadata: Metadata = {
  title: "Your bill",
  description: "View and download your bill.",
  robots: { index: false, follow: false, noarchive: true, nosnippet: true, noimageindex: true },
  referrer: "no-referrer",
  openGraph: { title: "Your bill", description: "View and download your bill.", siteName: "SoleSync", type: "website" },
};

const tamil = Noto_Sans_Tamil({ subsets: ["tamil"], display: "swap", preload: false });

export default function PublicReceiptPage({ params }: PageProps<"/r/[token]">) {
  return (
    <main id="main" className="min-h-dvh px-3 py-5 sm:px-5 sm:py-10 print:p-0">
      <Suspense fallback={<LoadingPanel label="Opening the bill" className="mx-auto h-[70dvh] max-w-xl" />}>
        <Receipt params={params} />
      </Suspense>
    </main>
  );
}

const PROBLEMS = {
  invalid: [LinkIcon, "This link does not open a bill", "Part of the link may be missing. Scan the QR code on your bill again, or ask the shop to send it once more."],
  expired: [Clock3, "This link has expired", "Links to bills work for a limited time. The shop can give you a new one."],
  revoked: [Ban, "This link was turned off", "The shop turned off this link or replaced it with a new one. Ask the shop for the current link."],
  busy: [Clock3, "Too many requests", "Wait a few minutes and open the link again."],
} as const;

async function Receipt({ params }: Pick<PageProps<"/r/[token]">, "params">) {
  await connection(); // the link's expiry and the rate limit read the clock
  const { token } = await params;
  const r = await openPublicReceipt(token, "receipt-view");
  if (!r.ok) {
    const [Icon, title, text] = PROBLEMS[r.reason];
    return (
      <div className="card mx-auto mt-[12dvh] max-w-md p-8 text-center">
        <Icon className="mx-auto size-8 text-muted" aria-hidden="true" />
        <h1 className="mt-4 text-xl font-bold text-balance text-ink">{title}</h1>
        <p className="mt-2 text-pretty text-ink-soft">{text}</p>
      </div>
    );
  }
  const { doc, loaded } = r;
  const ta = doc.lang === "ta";
  const sale = loaded.source.kind === "sale" ? loaded.source.sale : null;
  const [tone, Icon] = doc.banner ? (["bg-critical-soft text-critical", Ban] as const) : doc.kind === "return" || (sale && sale.status !== "completed") ? (["bg-warning-soft text-ink", Undo2] as const) : (["bg-mint-100 text-forest-900", CircleCheck] as const);
  return (
    <article lang={doc.lang} className="mx-auto max-w-xl" style={ta ? { fontFamily: `var(--font-jakarta), ${tamil.style.fontFamily}` } : undefined}>
      <div className="card overflow-hidden print:rounded-none print:border-0">
        <header className="px-5 pt-7 pb-6 text-center sm:px-8">
          {doc.shop.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- already sized by Cloudinary; the optimizer would only add a cached copy
            <img src={doc.shop.logoUrl} alt="" className="mx-auto max-h-20 max-w-48 object-contain" referrerPolicy="no-referrer" />
          ) : (
            <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-forest-900 text-lg font-bold text-white" aria-hidden="true">
              {shopInitials(doc.shop.name)}
            </span>
          )}
          <h1 className="mt-3 text-xl font-bold text-balance text-ink">{doc.shop.name}</h1>
          <p className="mt-1 text-sm text-pretty text-ink-soft">{[doc.shop.branch, doc.shop.address].filter(Boolean).join(", ")}</p>
          {doc.shop.gstin && <p className="mt-1 text-sm text-ink-soft">GSTIN {doc.shop.gstin}</p>}
          <p className="mt-6 text-sm text-ink-soft">{doc.grand.label}</p>
          <p className={cn("text-4xl font-bold text-ink tabular-nums", doc.banner && "line-through decoration-2")}>{doc.grand.value}</p>
          {(doc.status || doc.later.length > 0) && (
            <p className={cn("mt-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold", tone)}>
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              {doc.status}
            </p>
          )}
        </header>
        <Section title={[doc.title, doc.subtitle].filter(Boolean).join(", ")}>
          <Rows rows={doc.facts} strong />
          {doc.party && (
            <div className="mt-4 text-sm text-ink-soft">
              <p>{doc.labels.billTo}</p>
              <p className="font-semibold text-ink">{doc.party.name}</p>
              {doc.party.rows.map((row) => (
                <p key={row}>{row}</p>
              ))}
            </div>
          )}
        </Section>
        {doc.groups.map((g, i) => (
          <Section key={i} title={g.heading || doc.labels.item}>
            <ul className="divide-y divide-line">
              {g.lines.map((l, j) => (
                <li key={j} className="flex justify-between gap-4 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="font-semibold break-words text-ink">{l.name}</p>
                    <p className="text-sm text-ink-soft">{l.detail}</p>
                    <p className="mt-0.5 text-sm text-ink-soft tabular-nums">
                      {l.unitPaise === null ? `${l.quantity} ${l.quantity === 1 ? doc.labels.pair : doc.labels.pairs}` : `${l.quantity} × ${amount(l.unitPaise)}`}
                      {l.discountPaise > 0 && `, ${doc.labels.discount} ${amount(-l.discountPaise)}`}
                    </p>
                    {l.note && <p className="mt-1 text-sm font-semibold text-warning">{l.note}</p>}
                  </div>
                  <p className="shrink-0 font-semibold text-ink tabular-nums">{amount(l.totalPaise)}</p>
                </li>
              ))}
            </ul>
          </Section>
        ))}
        <Section title="">
          <Rows rows={doc.totals} />
          <div className="mt-2 flex items-baseline justify-between gap-4 border-t border-line pt-3">
            <p className="font-bold text-ink">{doc.grand.label}</p>
            <p className="text-xl font-bold text-ink tabular-nums">{doc.grand.value}</p>
          </div>
          <Rows rows={doc.settle} />
        </Section>
        <Section title={doc.payHeading}>
          <Rows rows={doc.payments} />
          {doc.payments.length === 0 && <p className="text-sm text-ink-soft">{doc.status}</p>}
        </Section>
        {doc.later.length > 0 && (
          <Section title={doc.labels.later}>
            <Rows rows={doc.later} />
          </Section>
        )}
        {(doc.policy || doc.statutory.length > 0) && (
          <Section title={doc.policy ? doc.labels.policy : ""}>
            {doc.policy && <p className="text-sm whitespace-pre-line text-ink-soft">{doc.policy}</p>}
            {doc.statutory.map((t) => (
              <p key={t} className="mt-2 text-sm text-ink-soft">
                {t}
              </p>
            ))}
          </Section>
        )}
        <footer className="border-t border-line px-5 py-6 text-center text-sm text-ink-soft sm:px-8">
          <p className="font-semibold whitespace-pre-line text-ink">{doc.thanks}</p>
          {doc.footer && <p className="mt-1 whitespace-pre-line">{doc.footer}</p>}
          {doc.shop.contact.length > 0 && <p className="mt-1 break-words">{doc.shop.contact.join(", ")}</p>}
        </footer>
      </div>
      <div className="sticky bottom-3 mt-4">
        <PublicActions path={`/r/${token}`} title={`${doc.shop.name}, ${doc.number}`} {...actionLabels(doc)} />
      </div>
      <p className="mt-5 text-center text-xs text-muted">Anyone with this link can open this bill, so share it only with people you trust.</p>
      <p className="mt-2 text-center text-xs text-muted">Powered by SoleSync</p>
    </article>
  );
}

const actionLabels = (doc: ReceiptDoc) => (doc.lang === "ta" ? { download: "PDF பதிவிறக்கு", share: "பகிர்", copied: "நகலெடுக்கப்பட்டது" } : { download: "Download PDF", share: "Share", copied: "Link copied" });

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-line px-5 py-5 sm:px-8">
      {title && <h2 className="mb-3 font-bold text-ink">{title}</h2>}
      {children}
    </section>
  );
}

function Rows({ rows, strong }: { rows: DocRow[]; strong?: boolean }) {
  if (!rows.length) return null;
  return (
    <dl className="space-y-1.5 text-sm">
      {rows.map((r, i) => (
        <div key={i} className="flex justify-between gap-4">
          <dt className="text-ink-soft">{r.label}</dt>
          <dd className={cn("text-end break-words tabular-nums", strong ? "font-semibold text-ink" : "text-ink")}>{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}
