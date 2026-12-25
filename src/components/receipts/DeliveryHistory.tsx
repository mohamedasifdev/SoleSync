import { Card } from "@/components/purchases/shared";
import { when } from "@/components/sales/shared";
import type { DeliveryView } from "@/lib/receipts/deliveries";

/** What each entry proves, and no more: opening a print window is not a printed bill, and an accepted email is not a read one. */
const TEXT: Record<DeliveryView["status"], string> = {
  print_opened: "Print window opened",
  pdf_created: "PDF made",
  whatsapp_opened: "WhatsApp opened",
  file_shared: "PDF handed to another app",
  email_sending: "Email started, result not known",
  email_accepted: "Email accepted by the mail server",
  email_printed: "Email shown in the server console, not sent",
  email_failed: "Email not sent",
  link_created: "Customer link made",
  link_revoked: "Customer link turned off",
  link_replaced: "Customer link replaced",
};

export function DeliveryHistory({ rows, timeZone }: { rows: DeliveryView[]; timeZone: string }) {
  return (
    <Card title="Printed and shared">
      {rows.length === 0 ? (
        <p className="text-sm text-muted">Not printed or shared yet.</p>
      ) : (
        <ul className="max-h-96 space-y-3 overflow-y-auto text-sm">
          {rows.map((r) => (
            <li key={r.id}>
              <p className={r.status === "email_failed" ? "font-semibold text-critical" : "font-semibold text-ink"}>
                {TEXT[r.status]}
                {r.recipient && <span className="font-normal text-ink-soft"> for {r.recipient}</span>}
              </p>
              <p className="text-xs text-muted">
                {when(r.at, timeZone)}, {r.userName}
                {r.detail && `. ${r.detail}`}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
