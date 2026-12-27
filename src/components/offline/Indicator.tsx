"use client";

import dynamic from "next/dynamic";
import { useSyncExternalStore } from "react";

/**
 * The sync status in the top bar, and what keeps this counter synchronized.
 * Loaded only for people who bill offline, or in a browser that still holds
 * offline bills, so everyone else downloads nothing.
 */
const Live = dynamic(() => import("./LiveIndicator").then((m) => m.LiveIndicator), { ssr: false });
const never = () => () => {};
const hasCounters = () => (localStorage.getItem("solesync.offline") ?? "{}") !== "{}";

export function OfflineIndicator({ slug, shopId, userId, branchId, enabled }: { slug: string; shopId: string; userId: string; branchId: string | null; enabled: boolean }) {
  const here = useSyncExternalStore(never, hasCounters, () => false);
  if (!branchId || !(enabled || here)) return null;
  return <Live key={`${shopId}:${userId}:${branchId}`} slug={slug} shopId={shopId} userId={userId} branchId={branchId} />;
}
