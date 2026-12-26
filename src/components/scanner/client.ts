import { newRequestKey } from "@/components/inventory/kit";
import type { ScanFailure, ScanResult, ScanSource, Symbology, Workflow } from "@/lib/scanning/contract";

/** Sends one scan event to the server. A failure says what happened and never throws. */
export type PendingScan = { eventId: string; value: string; format: Symbology | null; source: Exclude<ScanSource, "solescan">; at: string };
export const newScan = (value: string, source: PendingScan["source"], format: Symbology | null = null): PendingScan => ({ eventId: newRequestKey(), value, format, source, at: new Date().toISOString() });

export async function lookUp(slug: string, branchId: string, workflow: Workflow, scan: PendingScan): Promise<ScanResult | ScanFailure> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { status: "network", message: "You are offline. Nothing was added." };
  let res: Response;
  try {
    res = await fetch(`/api/w/${slug}/scan`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ v: 1, ...scan, deviceId: null, branchId, workflow }), cache: "no-store", signal: AbortSignal.timeout(15_000) });
  } catch {
    return { status: "network", message: "We couldn't reach the server. Nothing was added." };
  }
  const body = (await res.json().catch(() => null)) as (ScanResult & { message?: string }) | null;
  if (res.ok && body) return body;
  const message = body?.message ?? "The code could not be looked up. Try again.";
  return { status: res.status === 401 || res.status === 403 || res.status === 404 ? "denied" : res.status === 429 ? "limited" : "failed", message };
}
