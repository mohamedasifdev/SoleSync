import type { Metadata } from "next";
import { Search, ShieldCheck } from "lucide-react";
import { Suspense } from "react";
import { AppHeader } from "@/components/auth/AppHeader";
import { StatusToggle } from "@/components/workspace/AdminControls";
import { AssistantHealth } from "./AssistantHealth";
import { IntelligenceHealth } from "./IntelligenceHealth";
import { StatusBadge } from "@/components/workspace/ui";
import { Container } from "@/components/ui/Container";
import { listShops, listUsers } from "@/lib/rbac/admin";
import { requireSuperAdmin } from "@/lib/rbac/platform";
import { first } from "@/lib/search-params";
import { LoadingPanel } from "@/components/ui/LatticeLoader";

export const metadata: Metadata = { title: "Platform admin", robots: { index: false } };

export default function AdminPage({ searchParams }: PageProps<"/admin">) {
  return (
    <>
      <AppHeader />
      <main id="main">
        <Container className="py-8 sm:py-10">
          <Suspense fallback={<LoadingPanel className="h-64" />}>
            <Admin searchParams={searchParams} />
          </Suspense>
        </Container>
      </main>
    </>
  );
}

const date = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

async function Admin({ searchParams }: Pick<PageProps<"/admin">, "searchParams">) {
  // Platform role only. Shop roles grant nothing here.
  const admin = await requireSuperAdmin();
  const q = (first((await searchParams).q) ?? "").slice(0, 80);
  const [shops, users] = await Promise.all([listShops(q), listUsers(q)]);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="flex items-center gap-1.5 text-sm font-semibold text-mint-600">
            <ShieldCheck className="size-4" aria-hidden="true" />
            Super admin
          </p>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-ink">Platform admin</h1>
          <p className="mt-2 max-w-2xl text-muted">Registered shops and accounts. This is a directory: shop business data stays with each shop.</p>
        </div>
        <form className="relative w-full max-w-xs" role="search">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
          <input
            name="q"
            defaultValue={q}
            placeholder="Search shops and users"
            aria-label="Search shops and users"
            className="block h-11 w-full rounded-full bg-white ps-9 pe-4 text-sm ring-1 ring-line focus:ring-2 focus:ring-mint-500 focus:outline-none"
          />
        </form>
      </div>

      <section className="card mt-8 overflow-hidden" aria-labelledby="shops-title">
        <h2 id="shops-title" className="px-5 pt-5 font-bold text-ink sm:px-6">
          Shops <span className="font-medium text-muted">({shops.length})</span>
        </h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <thead className="border-y border-line bg-mint-50/60 text-xs tracking-wide text-muted uppercase">
              <tr>
                <th scope="col" className="px-5 py-2.5 font-semibold sm:px-6">Shop</th>
                <th scope="col" className="px-3 py-2.5 font-semibold">Owner</th>
                <th scope="col" className="px-3 py-2.5 text-right font-semibold">Members</th>
                <th scope="col" className="px-3 py-2.5 text-right font-semibold">Branches</th>
                <th scope="col" className="px-3 py-2.5 font-semibold">Status</th>
                <th scope="col" className="px-5 py-2.5 text-right font-semibold sm:px-6"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {shops.map((s) => (
                <tr key={s.id}>
                  <td className="px-5 py-3 sm:px-6">
                    <p className="font-semibold text-ink">{s.name}</p>
                    <p className="text-xs text-muted">{s.shopCode} · /w/{s.slug} · {date(s.createdAt)}</p>
                  </td>
                  <td className="px-3 py-3 text-ink-soft">{s.ownerEmail}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{s.members}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{s.branches}</td>
                  <td className="px-3 py-3"><StatusBadge status={s.status} /></td>
                  <td className="px-5 py-3 text-right sm:px-6"><StatusToggle kind="shop" id={s.id} name={s.name} active={s.status === "active"} /></td>
                </tr>
              ))}
              {shops.length === 0 && (
                <tr><td colSpan={6} className="px-6 py-8 text-center text-muted">No shops found.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <Suspense fallback={<LoadingPanel className="mt-6 h-48" />}>
        <AssistantHealth />
      </Suspense>
      <Suspense fallback={<LoadingPanel className="mt-6 h-20" />}>
        <IntelligenceHealth />
      </Suspense>

      <section className="card mt-6 overflow-hidden" aria-labelledby="users-title">
        <h2 id="users-title" className="px-5 pt-5 font-bold text-ink sm:px-6">
          Accounts <span className="font-medium text-muted">({users.length})</span>
        </h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <thead className="border-y border-line bg-mint-50/60 text-xs tracking-wide text-muted uppercase">
              <tr>
                <th scope="col" className="px-5 py-2.5 font-semibold sm:px-6">Account</th>
                <th scope="col" className="px-3 py-2.5 font-semibold">Platform role</th>
                <th scope="col" className="px-3 py-2.5 text-right font-semibold">Shops</th>
                <th scope="col" className="px-3 py-2.5 font-semibold">Status</th>
                <th scope="col" className="px-5 py-2.5 text-right font-semibold sm:px-6"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="px-5 py-3 sm:px-6">
                    <p className="font-semibold text-ink">{u.name}</p>
                    <p className="text-xs text-muted">{u.email}{u.verified ? "" : " · unverified"} · joined {date(u.createdAt)}</p>
                  </td>
                  <td className="px-3 py-3 text-ink-soft">{u.platformRole === "super_admin" ? "Super admin" : "User"}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{u.shops}</td>
                  <td className="px-3 py-3"><StatusBadge status={u.status} /></td>
                  <td className="px-5 py-3 text-right sm:px-6">
                    <StatusToggle kind="user" id={u.id} name={u.email} active={u.status === "active"} disabled={u.id === admin.id || u.platformRole === "super_admin"} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
