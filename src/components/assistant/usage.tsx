import type { UsageSum } from "@/lib/ai/usage";
import { Metrics } from "@/components/reports/pieces";
import type { Metric } from "@/lib/reports/types";

/** What the assistant used, for the owner's page and the platform page. */

const usd = (micros: number) => {
  const n = micros / 1e6;
  return `$${n.toFixed(n > 0 && n < 0.1 ? 4 : 2)}`;
};

export function UsageFigures({ u, more = [], free = false }: { u: UsageSum; more?: Metric[]; /** The AI service costs nothing. */ free?: boolean }) {
  const m = (key: string, label: string, value: number): Metric => ({ key, label, type: "int", value, help: "" });
  return (
    <>
      <div className="@container min-w-0">
        <Metrics metrics={[m("q", "Questions", u.questions), m("ok", "Answered", u.answered), m("fail", "Failed", u.failed), m("requests", "Requests to the AI service", u.requests), m("in", "Tokens read", u.inputTokens), m("out", "Tokens written", u.outputTokens), ...more]} narrow />
      </div>
      <div className="card p-5 text-sm sm:p-6">
        <p className="text-muted">Estimated cost</p>
        <p className="mt-0.5 text-2xl font-bold text-ink tabular-nums">{usd(u.costMicros)}</p>
        <p className="mt-1.5 max-w-prose text-ink-soft">
          {free ? "The AI service runs on a free plan. When the day's allowance is used up the assistant stops until the next day, and nothing is charged." : "Worked out from published prices without tax. It is not a bill: the AI service's own invoice decides, and it goes to whoever runs SoleSync."}
          {u.unpriced > 0 && ` ${u.unpriced} questions used a model whose price is not known and are not in it.`}
        </p>
      </div>
    </>
  );
}
