import { toBase64, type PendingPicture, type VisualIndex } from "@/lib/visual/model";
import { EyeError, load, look } from "./eye";

/** Works through the shop's product pictures in this browser, a few at a time. Each batch is saved, so stopping loses nothing. */

export type Batch = VisualIndex & { next: PendingPicture[] };
export class SaveError extends Error {}

const url = (slug: string) => `/api/w/${encodeURIComponent(slug)}/visual/pictures`;
async function answer<T>(res: Promise<Response>): Promise<T> {
  const r = await res.catch(() => null);
  if (!r) throw new EyeError("network");
  const data = (await r.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!r.ok || !data) throw new SaveError(data?.message ?? "The pictures could not be saved. Try again.");
  return data;
}
const post = (slug: string, body: unknown) => answer<{ ok: true }>(fetch(url(slug), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
export const retryFailed = (slug: string) => post(slug, { retry: true });

export async function prepareAll({ slug, product, signal, onShare, onIndex, onTime }: { slug: string; product?: string; signal: AbortSignal; onShare?: (share: number) => void; onIndex?: (i: Batch, done: number) => void; onTime?: (ms: number) => void }) {
  const next = () => answer<Batch>(fetch(`${url(slug)}${product ? `?product=${product}` : ""}`, { signal, cache: "no-store" }));
  let batch = await next();
  if (batch.on && batch.next.length) await load(onShare);
  while (batch.on && batch.next.length && !signal.aborted) {
    const rows: { productId: string; assetId: string; vector?: string; reason?: string }[] = [];
    let trouble: unknown = null;
    for (const p of batch.next) {
      if (signal.aborted) break;
      const from = performance.now();
      try {
        const seen = await look(p.url || "data:,");
        rows.push({ productId: p.productId, assetId: p.assetId, vector: toBase64(seen.vector) });
      } catch (e) {
        // A picture that cannot be read is noted and passed over. A lost connection or a full memory stops the work.
        if (e instanceof EyeError && (e.reason === "picture" || e.reason === "small")) rows.push({ productId: p.productId, assetId: p.assetId, reason: e.reason });
        else {
          trouble = e;
          break;
        }
      }
      onTime?.(performance.now() - from);
      onIndex?.(batch, rows.length);
    }
    if (rows.length) await post(slug, { rows });
    if (trouble) throw trouble;
    if (signal.aborted) break;
    batch = await next();
    onIndex?.(batch, 0);
  }
  return batch;
}
