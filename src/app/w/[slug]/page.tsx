import type { Metadata } from "next";
import { Building2, CheckCircle2, LogOut, MapPin, Palette, Settings2, Store, type LucideIcon } from "lucide-react";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { logoutAction } from "@/app/actions/auth";
import { AccountCard } from "@/components/auth/AccountCard";
import { ShopLogo } from "@/components/onboarding/ShopLogo";
import { Container } from "@/components/ui/Container";
import { LogoMark } from "@/components/ui/Logo";
import { requireUser } from "@/lib/auth/session";
import { first } from "@/lib/search-params";
import { DEFAULT_ACCENT, cityLine, formatMobile } from "@/lib/shop/branding";
import {
  BRANCH_MODES,
  BUSINESS_TYPES,
  GST_STATUSES,
  LANGUAGES,
  TIMEZONES,
} from "@/lib/shop/constants";
import { getWorkspaceForUser, type WorkspaceView } from "@/lib/shop/workspace";

export const metadata: Metadata = { title: "Workspace", robots: { index: false } };

export default function WorkspacePage({ params, searchParams }: PageProps<"/w/[slug]">) {
  return (
    <Suspense fallback={<WorkspaceSkeleton />}>
      <WorkspaceContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function WorkspaceContent({ params, searchParams }: Pick<PageProps<"/w/[slug]">, "params" | "searchParams">) {
  const { slug } = await params;
  const user = await requireUser(`/w/${slug}`);
  // Membership is checked on the server; another shop's slug looks like one that does not exist.
  const ws = await getWorkspaceForUser(user.id, slug);
  if (!ws) notFound();
  const welcome = first((await searchParams).welcome) === "1";

  return (
    <>
      <WorkspaceHeader ws={ws} />
      <main id="main">
        <Container className="py-8 sm:py-12">
          {welcome && (
            <div role="status" className="mb-8 flex items-start gap-3 rounded-2xl bg-forest-900 p-5 text-white sm:items-center sm:p-6">
              <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-mint-400 sm:mt-0" aria-hidden="true" />
              <div>
                <p className="font-bold">Your workspace is ready</p>
                <p className="text-sm text-white/75">
                  {ws.shop.branding.displayName} is set up with its first branch, {ws.mainBranch?.name ?? "Main branch"}, and you as the owner.
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-col gap-1">
            <p className="text-sm font-semibold text-mint-600">Workspace · {ws.shop.shopCode}</p>
            <h1 className="text-3xl font-bold tracking-tight text-ink sm:text-4xl">{ws.shop.business.shopName}</h1>
            <p className="mt-2 max-w-2xl text-muted">
              Your shop details are saved. Billing, products and stock tools arrive in the next phases of the beta.
            </p>
          </div>

          <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="grid gap-6 md:grid-cols-2">
              <InfoCard icon={Store} title="Business">
                <Item label="Owner" value={ws.shop.business.ownerName} />
                <Item label="Email" value={ws.shop.business.email} />
                <Item label="Mobile" value={formatMobile(ws.shop.business.mobile)} />
                <Item label="Type" value={label(BUSINESS_TYPES, ws.shop.business.businessType)} />
                <Item label="GST" value={ws.shop.business.gstin || label(GST_STATUSES, ws.shop.business.gstStatus)} />
              </InfoCard>
              <InfoCard icon={MapPin} title="Address">
                <p className="text-sm leading-relaxed text-ink">
                  {ws.shop.address.street}
                  <br />
                  {cityLine(ws.shop.address.city, ws.shop.address.district)}
                  <br />
                  {ws.shop.address.state} {ws.shop.address.pincode}
                  <br />
                  {ws.shop.address.country}
                </p>
              </InfoCard>
              <InfoCard icon={Building2} title="Main branch">
                <Item label="Name" value={ws.mainBranch?.name ?? "—"} />
                <Item label="Code" value={ws.mainBranch?.code ?? "—"} />
                <Item label="Setup" value={label(BRANCH_MODES, ws.shop.preferences.branchMode)} />
                <Item label="Your role" value={ws.role[0].toUpperCase() + ws.role.slice(1)} />
              </InfoCard>
              <InfoCard icon={Settings2} title="Preferences">
                <Item label="Language" value={label(LANGUAGES, ws.shop.preferences.language)} />
                <Item label="Currency" value={ws.shop.preferences.currency} />
                <Item label="Time zone" value={label(TIMEZONES, ws.shop.preferences.timezone)} />
                <Item label="UPI ID" value={ws.shop.preferences.upiId || "Not added"} />
              </InfoCard>
              <InfoCard icon={Palette} title="Branding" className="md:col-span-2">
                <div className="flex items-center gap-4">
                  <ShopLogo name={ws.shop.branding.displayName} logoUrl={ws.shop.branding.logoUrl} accent={ws.shop.branding.accentColor} size="lg" />
                  <div className="min-w-0 text-sm">
                    <p className="font-semibold text-ink">{ws.shop.branding.displayName}</p>
                    <p className="mt-1 flex items-center gap-2 text-muted">
                      <span
                        className="size-3.5 rounded-full ring-1 ring-black/10"
                        style={{ backgroundColor: ws.shop.branding.accentColor || DEFAULT_ACCENT }}
                        aria-hidden="true"
                      />
                      {ws.shop.branding.accentColor || "SoleSync green (default)"} · {ws.shop.branding.logoUrl ? "Custom logo" : "Initials logo"}
                    </p>
                  </div>
                </div>
              </InfoCard>
            </div>
            <div className="lg:self-start">
              <AccountCard user={user} />
            </div>
          </div>
        </Container>
      </main>
    </>
  );
}

/** The shop's own identity leads; SoleSync steps back to "Powered by". */
function WorkspaceHeader({ ws }: { ws: WorkspaceView }) {
  const { branding } = ws.shop;
  return (
    <header className="border-b border-line bg-white/80 backdrop-blur-md">
      <div className="h-1" style={{ backgroundColor: branding.accentColor || DEFAULT_ACCENT }} aria-hidden="true" />
      <Container className="flex h-16 items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <ShopLogo name={branding.displayName} logoUrl={branding.logoUrl} accent={branding.accentColor} size="sm" />
          <div className="min-w-0">
            <p className="truncate leading-tight font-bold text-ink">{branding.displayName}</p>
            <p className="flex items-center gap-1 text-[11px] text-muted">
              Powered by <LogoMark className="h-3" />
              <span className="font-semibold text-ink-soft">SoleSync</span>
            </p>
          </div>
        </div>
        <form action={logoutAction}>
          <button
            type="submit"
            className="inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold text-ink-soft transition-colors hover:bg-mint-100 hover:text-forest-900"
          >
            <LogOut className="size-4" aria-hidden="true" />
            <span className="hidden sm:inline">Log out</span>
            <span className="sr-only sm:hidden">Log out</span>
          </button>
        </form>
      </Container>
    </header>
  );
}

function InfoCard({ icon: Icon, title, className, children }: { icon: LucideIcon; title: string; className?: string; children: ReactNode }) {
  return (
    <section className={`card p-5 sm:p-6 ${className ?? ""}`} aria-label={title}>
      <h2 className="flex items-center gap-2 text-sm font-bold text-ink">
        <span className="flex size-8 items-center justify-center rounded-xl bg-mint-100 text-forest-900">
          <Icon className="size-4" aria-hidden="true" />
        </span>
        {title}
      </h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Item({ label: name, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 border-b border-line/70 py-2 text-sm last:border-0">
      <span className="text-muted">{name}</span>
      <span className="text-right font-medium break-all text-ink">{value}</span>
    </div>
  );
}

const label = (list: readonly { value: string; label: string }[], value: string) => list.find((o) => o.value === value)?.label ?? value;

function WorkspaceSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading workspace">
      <div className="h-17 border-b border-line bg-white/80" />
      <Container className="space-y-6 py-12">
        <div className="h-10 w-72 animate-pulse rounded-lg bg-white/70" />
        <div className="grid gap-6 md:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="h-48 animate-pulse rounded-3xl bg-white/70" />
          ))}
        </div>
      </Container>
    </div>
  );
}
