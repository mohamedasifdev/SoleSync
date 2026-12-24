import type { Metadata } from "next";
import { Building2, CheckCircle2, KeyRound, MapPin, Palette, Settings2, Store, type LucideIcon } from "lucide-react";
import { Suspense, type ReactNode } from "react";
import { AccountCard } from "@/components/auth/AccountCard";
import { ShopLogo } from "@/components/onboarding/ShopLogo";
import { RoleBadge } from "@/components/workspace/ui";
import { Container } from "@/components/ui/Container";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { PERMISSIONS, ROLE_LABELS, ROLE_PERMISSIONS, ROLE_SUMMARY } from "@/lib/rbac/permissions";
import { first } from "@/lib/search-params";
import { DEFAULT_ACCENT, cityLine, formatMobile } from "@/lib/shop/branding";
import { BRANCH_MODES, BUSINESS_TYPES, GST_STATUSES, LANGUAGES, TIMEZONES } from "@/lib/shop/constants";
import { Branch } from "@/models/Branch";
import { Shop } from "@/models/Shop";

export const metadata: Metadata = { title: "Workspace", robots: { index: false } };

export default function WorkspacePage({ params, searchParams }: PageProps<"/w/[slug]">) {
  return (
    <main id="main">
      <Container className="py-8 sm:py-10">
        <Suspense fallback={<OverviewSkeleton />}>
          <Overview params={params} searchParams={searchParams} />
        </Suspense>
      </Container>
    </main>
  );
}

async function Overview({ params, searchParams }: Pick<PageProps<"/w/[slug]">, "params" | "searchParams">) {
  const { slug } = await params;
  const { user, ctx } = await requireWorkspace(slug);
  const query = await searchParams;
  const welcome = first(query.welcome) === "1";
  const joined = first(query.joined) === "1";

  // Every read below is pinned to the authorized shop (and branch).
  const showBusiness = can(ctx, "settings.view");
  const [shop, branch] = await Promise.all([
    showBusiness ? Shop.findById(ctx.shop.id).select("business address preferences").lean() : null,
    ctx.currentBranch ? Branch.findOne({ _id: ctx.currentBranch.id, shopId: ctx.shop.id }).select("name code isMain address phone").lean() : null,
  ]);

  return (
    <>
      {(welcome || joined) && (
        <div role="status" className="mb-8 flex items-start gap-3 rounded-2xl bg-forest-900 p-5 text-white sm:items-center sm:p-6">
          <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-mint-400 sm:mt-0" aria-hidden="true" />
          <div>
            <p className="font-bold">{joined ? `Welcome to ${ctx.shop.displayName}` : "Your workspace is ready"}</p>
            <p className="text-sm text-white/75">
              {joined
                ? `You joined as ${ROLE_LABELS[ctx.role]}.`
                : `${ctx.shop.displayName} is set up with its first branch and you as the owner.`}
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-1">
        <p className="text-sm font-semibold text-mint-600">Workspace · {ctx.shop.shopCode}</p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-bold tracking-tight text-ink sm:text-4xl">{ctx.shop.displayName}</h1>
          <RoleBadge role={ctx.role} />
        </div>
        <p className="mt-2 max-w-2xl text-muted">Billing, products and stock tools arrive in the next phases of the beta.</p>
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid content-start gap-6 md:grid-cols-2">
          <InfoCard icon={Building2} title="Current branch">
            {branch ? (
              <>
                <Item label="Branch" value={`${branch.name}${branch.isMain ? " (main)" : ""}`} />
                <Item label="Code" value={branch.code} />
                <Item label="Location" value={cityLine(branch.address?.city ?? "", branch.address?.district ?? "") || "—"} />
                {branch.phone && <Item label="Phone" value={formatMobile(branch.phone)} />}
              </>
            ) : (
              <p className="text-sm text-muted">You are not assigned to an active branch yet. Ask the shop owner to assign you.</p>
            )}
          </InfoCard>

          <InfoCard icon={KeyRound} title="Your access">
            <p className="text-sm text-ink-soft">{ROLE_SUMMARY[ctx.role]}</p>
            <ul className="mt-3 space-y-1.5 text-sm">
              {ROLE_PERMISSIONS[ctx.role]
                .filter((p) => p !== "workspace.view")
                .map((p) => (
                  <li key={p} className="flex items-start gap-2 text-ink">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-mint-600" aria-hidden="true" />
                    {PERMISSIONS[p]}
                  </li>
                ))}
            </ul>
            <p className="mt-3 text-xs text-muted">
              {ctx.role === "owner" ? "All branches" : `Branches: ${ctx.branches.map((b) => b.name).join(", ") || "none"}`}
            </p>
          </InfoCard>

          {shop?.business && (
            <InfoCard icon={Store} title="Business">
              <Item label="Owner" value={shop.business.ownerName} />
              <Item label="Email" value={shop.business.email} />
              <Item label="Mobile" value={formatMobile(shop.business.mobile)} />
              <Item label="Type" value={label(BUSINESS_TYPES, shop.business.businessType)} />
              <Item label="GST" value={shop.business.gstin || label(GST_STATUSES, shop.business.gstStatus)} />
            </InfoCard>
          )}
          {shop?.address && (
            <InfoCard icon={MapPin} title="Registered address">
              <p className="text-sm leading-relaxed text-ink">
                {shop.address.street}
                <br />
                {cityLine(shop.address.city, shop.address.district)}
                <br />
                {shop.address.state} {shop.address.pincode}
                <br />
                {shop.address.country}
              </p>
            </InfoCard>
          )}
          {shop?.preferences && (
            <InfoCard icon={Settings2} title="Preferences">
              <Item label="Language" value={label(LANGUAGES, shop.preferences.language)} />
              <Item label="Currency" value={shop.preferences.currency} />
              <Item label="Time zone" value={label(TIMEZONES, shop.preferences.timezone)} />
              <Item label="UPI ID" value={shop.preferences.upiId || "Not added"} />
              <Item label="Branches" value={label(BRANCH_MODES, shop.preferences.branchMode)} />
            </InfoCard>
          )}
          {showBusiness && (
            <InfoCard icon={Palette} title="Branding">
              <div className="flex items-center gap-4">
                <ShopLogo name={ctx.shop.displayName} logoUrl={ctx.shop.logoUrl} accent={ctx.shop.accentColor} size="lg" />
                <div className="min-w-0 text-sm">
                  <p className="font-semibold text-ink">{ctx.shop.displayName}</p>
                  <p className="mt-1 flex items-center gap-2 text-muted">
                    <span className="size-3.5 rounded-full ring-1 ring-black/10" style={{ backgroundColor: ctx.shop.accentColor || DEFAULT_ACCENT }} aria-hidden="true" />
                    {ctx.shop.accentColor || "SoleSync green"} · {ctx.shop.logoUrl ? "Custom logo" : "Initials logo"}
                  </p>
                </div>
              </div>
            </InfoCard>
          )}
        </div>
        <div className="lg:self-start">
          <AccountCard user={user} />
        </div>
      </div>
    </>
  );
}

function InfoCard({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <section className="card p-5 sm:p-6" aria-label={title}>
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

function OverviewSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading workspace" className="space-y-6">
      <div className="h-10 w-72 animate-pulse rounded-lg bg-white/70" />
      <div className="grid gap-6 md:grid-cols-2">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-48 animate-pulse rounded-3xl bg-white/70" />
        ))}
      </div>
    </div>
  );
}
