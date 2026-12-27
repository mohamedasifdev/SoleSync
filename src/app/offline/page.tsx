import type { Metadata } from "next";
import { OfflineApp } from "@/components/offline/OfflineApp";
import { LogoMark } from "@/components/ui/Logo";
import { OfflineRetry } from "@/components/pwa/OfflineRetry";

export const metadata: Metadata = { title: "SoleSync offline", robots: { index: false } };

/**
 * Shown by the service worker when a page can't load without a connection.
 * The page itself is static and identical for everyone: it holds no shop,
 * user or stock data. On a prepared counter it opens that device's own
 * database after the PIN.
 */
export default function OfflinePage() {
  return (
    <OfflineApp>
      <main id="main" className="flex min-h-dvh items-center justify-center px-5 py-12">
        <div className="w-full max-w-md text-center">
          <div className="mx-auto flex size-20 items-center justify-center rounded-3xl bg-forest-900 shadow-lift">
            <LogoMark light eager className="h-7" />
          </div>
          <h1 className="mt-7 text-2xl font-bold tracking-tight text-balance text-ink sm:text-3xl">You&apos;re offline</h1>
          <p className="mt-3 text-pretty text-muted">
            SoleSync needs the internet to load your shop&apos;s stock, products and team. Anything you already saved is safe on the server.
          </p>
          <OfflineRetry />
        </div>
      </main>
    </OfflineApp>
  );
}
