import type { Metadata } from "next";
import Link from "next/link";
import { Building2, CheckCircle2, KeyRound, MapPin, Palette, Settings2, Store, type LucideIcon } from "lucide-react";
import { Suspense, type ReactNode } from "react";
import { AccountCard } from "@/components/auth/AccountCard";
import { ShopLogo } from "@/components/onboarding/ShopLogo";
import { Container } from "@/components/ui/Container";
import { can, requireWorkspace } from "@/lib/rbac/context";
import { PERMISSIONS, ROLE_PERMISSIONS, ROLE_SUMMARY } from "@/lib/rbac/permissions";
import { DEFAULT_ACCENT, cityLine, formatMobile } from "@/lib/shop/branding";
import { BRANCH_MODES, BUSINESS_TYPES, GST_STATUSES, LANGUAGES, TIMEZONES } from "@/lib/shop/constants";
import { Branch } from "@/models/Branch";
import { Shop } from "@/models/Shop";

export const metadata: Metadata = { title: "Settings", robots: { index: false } };

export default function SettingsPage({ params }: PageProps<"/w/[slug]/settings">) {
  return (
    <main id="main" className="flex-1">
      <Container className="py-6 sm:py-8">
        <Suspense fallback={<SettingsSkeleton />}>
          <Settings params={params} />
        </Suspense>
      </Container>
    </main>
  );
}

async function Settings({ params }: Pick<PageProps<"/w/[slug]/settings">, "params">) {
  const { slug } = await params;
  const { user, ctx } = await requireWorkspace(slug);

  // Business details are owner-only; they are not loaded for other roles.
  const showBusiness = can(ctx, "settings.view");
  const [shop, branch] = await Promise.all([
    showBusiness ? Shop.findById(ctx.shop.id).select("business address preferences").lean() : null,
    ctx.currentBranch ? Branch.findOne({ _id: ctx.currentBranch.id, shopId: ctx.shop.id }).select("name code isMain address phone").lean() : null,
  ]);

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">Settings</h1>
        <p className="mt-2 max-w-2xl text-muted">
          {showBusiness
            ? "Your account, your access, and the business details saved when the shop was registered. Editing these comes in a later update."
            : "Your account, your access and the branch you are working at."}
          {can(ctx, "settings.manage") && (
            <>
              {" "}
              Discount limits, tax and returns rules are in{" "}
              <Link href={`/w/${ctx.shop.slug}/billing/settings`} className="font-semibold text-forest-800 underline underline-offset-2">
                Billing settings
              </Link>
              .
            </>
          )}
        </p>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid content-start gap-5 md:grid-cols-2">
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

          <InfoCard icon={Building2} title="Current branch">
            {branch ? (
              <>
                <Item label="Branch" value={`${branch.name}${branch.isMain ? " (main)" : ""}`} />
                <Item label="Code" value={branch.code} />
                <Item label="Location" value={cityLine(branch.address?.city ?? "", branch.address?.district ?? "") || "Not set"} />
                {branch.phone && <Item label="Phone" value={formatMobile(branch.phone)} />}
              </>
            ) : (
              <p className="text-sm text-muted">You are not assigned to an active branch yet. Ask the shop owner to assign you.</p>
            )}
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
                    {ctx.shop.accentColor || "SoleSync green"}, {ctx.shop.logoUrl ? "custom logo" : "initials logo"}
                  </p>
                </div>
              </div>
            </InfoCard>
          )}
        </div>
        <div id="account" className="scroll-mt-24 lg:self-start">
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

function SettingsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading settings" className="space-y-6">
      <div className="h-9 w-48 animate-pulse rounded-lg bg-white/70" />
      <div className="grid gap-5 md:grid-cols-2">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-48 animate-pulse rounded-3xl bg-white/70" />
        ))}
      </div>
    </div>
  );
}
