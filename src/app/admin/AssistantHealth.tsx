import { CheckCircle2, TriangleAlert } from "lucide-react";
import { UsageFigures } from "@/components/assistant/usage";
import { platformUsage } from "@/lib/ai/usage";
import { requireSuperAdmin } from "@/lib/rbac/platform";

/** Whether the assistant's AI service works, and what all shops together used. No shop, person or conversation is named. */
export async function AssistantHealth() {
  await requireSuperAdmin();
  const u = await platformUsage();
  const troubled = u.errors.reduce((n, e) => n + e.n, 0);
  return (
    <section aria-labelledby="ai-title" className="mt-6 grid gap-4">
      <div>
        <h2 id="ai-title" className="font-bold text-ink">
          AI assistant
        </h2>
        <p className="mt-1 flex items-start gap-2 text-sm text-ink-soft">
          {u.configured ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-forest-700" aria-hidden="true" /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />}
          <span>
            {u.configured ? `Connected to ${u.company}, model ${u.model}.` : "Not connected: no key is set on the server."}
            {u.lastAnswer && ` Last answer ${new Date(u.lastAnswer).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}.`}
            {` Errors in 24 hours: ${troubled ? u.errors.map((e) => `${e.code.replaceAll("_", " ")} ${e.n}`).join(", ") : "none"}.`}
          </span>
        </p>
        <p className="mt-1 text-sm text-muted">
          This month, all shops together. The assistant stops at an estimated ${u.limits.monthlyUsd} a month or {u.limits.perDay.toLocaleString("en-IN")} questions a day.
        </p>
      </div>
      <UsageFigures u={u.total} more={[{ key: "shops", label: "Shops using it", type: "int", value: u.shops, help: "" }]} />
    </section>
  );
}
