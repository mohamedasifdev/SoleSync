import { CheckCircle2, TriangleAlert } from "lucide-react";
import { platformIntel } from "@/lib/intelligence/schedule";
import { requireSuperAdmin } from "@/lib/rbac/platform";
import { VISION } from "@/lib/visual/model";

const n = (x: number) => x.toLocaleString("en-IN");
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** Whether forecasts are being calculated and how long they take, for all shops together. No shop, product or figure of theirs is shown. */
export async function IntelligenceHealth() {
  await requireSuperAdmin();
  const h = await platformIntel();
  const Icon = h.failed ? TriangleAlert : CheckCircle2;
  return (
    <section aria-labelledby="intel-title" className="mt-6">
      <h2 id="intel-title" className="font-bold text-ink">
        Retail intelligence
      </h2>
      <p className="mt-1 flex items-start gap-2 text-sm text-ink-soft">
        <Icon className={`mt-0.5 size-4 shrink-0 ${h.failed ? "text-warning" : "text-forest-700"}`} aria-hidden="true" />
        <span>
          Forecast engine {h.engine}, used by {n(h.shops)} {h.shops === 1 ? "shop" : "shops"}. In 7 days: {n(h.done)} calculated, {n(h.failed)} failed
          {h.done > 0 && `, ${seconds(h.avgMs)} on average and ${seconds(h.maxMs)} at most`}.{h.last && ` Last one ${h.last.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}.`}
          {` Daily schedule: ${(process.env.CRON_SECRET ?? "").length >= 16 ? "set up" : "not set up, so forecasts are calculated at the first visit of a day"}.`}
        </span>
      </p>
      <p className="mt-1 text-sm text-muted">
        Picture search: {VISION.name}, {VISION.licence}. {n(h.pictures)} {h.pictures === 1 ? "picture" : "pictures"} prepared, about {((h.pictures * (VISION.size + 200)) / 1e6).toFixed(1)} MB{h.other > 0 && `, and ${n(h.other)} of an earlier model waiting to be renewed`}. Forecasts and pictures use no paid service.
      </p>
    </section>
  );
}
