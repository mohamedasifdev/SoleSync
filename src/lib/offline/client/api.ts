import { connectionFailed } from "./connection";

export type Failure = { ok: false; code: string; message: string };
export type Answer<T> = { ok: true; data: T } | Failure;

/** One question to the server. Never throws; "network" means it could not be asked or the answer was lost. */
export async function ask<T>(slug: string, action: string, body: unknown, timeout = 30_000): Promise<Answer<T>> {
  try {
    const res = await fetch(`/api/w/${slug}/offline/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(timeout) });
    if (!res.headers.get("content-type")?.includes("json")) throw new Error("not our server");
    const data = await res.json();
    if (res.ok) return { ok: true, data: data as T };
    return { ok: false, code: String(data?.error ?? "failed"), message: String(data?.message ?? "The server could not do this. Try again.") };
  } catch {
    connectionFailed();
    return { ok: false, code: "network", message: "SoleSync could not be reached." };
  }
}
