import "server-only";
import { createHash } from "node:crypto";
import { DEFAULT_ACCENT, readableOn } from "@/lib/shop/branding";
import { rateLimit, retryMessage } from "@/lib/auth/rate-limit";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { ReceiptDelivery } from "@/models/Receipts";
import { EmailError, maskAddress, sendEmail } from "@/lib/email/transport";
import { deliveryRow } from "./deliveries";
import { describe, linkFor, loadForMember, receiptShop } from "./documents";
import type { Actor } from "./links";
import { loadLogo } from "./logo";
import type { ReceiptDoc } from "./model";
import { receiptPdf } from "./pdf";
import type { ReceiptFormat, ReceiptLanguage } from "./settings";
import { receiptFileName } from "./share";

/**
 * Sends one bill to one address, because someone pressed Send. The row in the
 * history is written first and carries the request key, so a double tap or a
 * retry after a lost connection cannot send the bill twice.
 */

/** Mail servers commonly refuse from 10 MB; receipts are far smaller. Above this only the link is sent. */
const MAX_ATTACHMENT = 5 * 1024 * 1024;
/** The same bill to the same address again: probably a double tap in two windows. */
const REPEAT_MS = 30_000;
/** After this long without an answer, the server that was sending has gone. */
const STALE_MS = 3 * 60_000;

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const oneLine = (v: string) => v.replace(/[\r\n\t]+/g, " ").trim();

function message(doc: ReceiptDoc, o: { accent: string; url: string | null; expires: string; attached: boolean }) {
  const isSale = doc.kind === "sale";
  const thing = isSale ? "bill" : "receipt";
  const heading = doc.banner ? `Your cancelled bill from ${doc.shop.name}` : `Your ${thing} from ${doc.shop.name}`;
  const intro = o.attached ? `Your ${thing} ${doc.number} is attached as a PDF.` : `Your ${thing} ${doc.number} is ready to view.`;
  const rows = [...doc.facts.slice(0, 2), ...(doc.banner ? [{ label: doc.labels.status, value: doc.status }] : []), doc.grand];
  const linkNote = o.url ? `This link opens only this ${thing}, for anyone who has it, until ${o.expires}. Share it with care.` : "";
  const reason = `${doc.shop.name} sent you this ${thing} from its billing counter. If it is not yours, you can ignore this email.`;
  const text = [heading, "", intro, "", ...rows.map((r) => `${r.label}: ${r.value}`), ...(o.url ? ["", `View your ${thing}:`, o.url, "", linkNote] : []), "", doc.thanks, "", "--", reason, [doc.shop.name, doc.shop.address, ...doc.shop.contact].filter(Boolean).join(", "), "Powered by SoleSync"].join("\n");
  const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Noto Sans Tamil',Helvetica,Arial,sans-serif";
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(heading)}</title></head>
<body style="margin:0;padding:0;background:#eef6f1"><div style="display:none;max-height:0;overflow:hidden">${esc(`${doc.number}, ${doc.grand.value}`)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef6f1"><tr><td align="center" style="padding:28px 12px;font-family:${FONT}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #dcebe3;border-radius:20px"><tr><td style="padding:28px">
${doc.shop.logoUrl ? `<img src="${esc(doc.shop.logoUrl)}" alt="${esc(doc.shop.name)}" height="48" style="display:block;height:48px;width:auto;max-width:200px;margin:0 0 16px">` : ""}
<h1 style="margin:0 0 8px;font-size:21px;line-height:28px;color:#0f1f18">${esc(heading)}</h1>
<p style="margin:0 0 20px;font-size:15px;line-height:23px;color:#3d4f47">${esc(intro)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px;line-height:22px;color:#0f1f18">${rows.map((r, i) => `<tr><td style="padding:8px 12px 8px 0;border-top:1px solid #dcebe3;color:#3d4f47">${esc(r.label)}</td><td align="right" style="padding:8px 0;border-top:1px solid #dcebe3;font-weight:700${i === rows.length - 1 ? ";font-size:19px" : ""}">${esc(r.value)}</td></tr>`).join("")}</table>
${o.url ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 12px"><tr><td style="border-radius:999px;background:${o.accent}"><a href="${esc(o.url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:600;line-height:20px;color:${readableOn(o.accent)};text-decoration:none">View your ${thing}</a></td></tr></table><p style="margin:0;font-size:13px;line-height:20px;color:#66776f">${esc(linkNote)}</p>` : ""}
<p style="margin:22px 0 0;font-size:15px;line-height:23px;color:#0f1f18">${esc(doc.thanks).replace(/\n/g, "<br>")}</p>
</td></tr></table>
<p style="max-width:520px;margin:16px auto 0;font-size:12px;line-height:18px;color:#66776f">${esc(reason)}<br>${esc([doc.shop.name, doc.shop.address, ...doc.shop.contact].filter(Boolean).join(", "))}<br>Powered by SoleSync</p>
</td></tr></table></body></html>`;
  return { subject: `${heading}: ${doc.number}`, text, html };
}

/** What the person at the counter is told. Server details stay in the server's log. */
const FAILURES: Record<EmailError["kind"], [detail: string, message: string]> = {
  not_configured: ["Email is not set up", "Email is not set up for SoleSync yet, so nothing was sent. Share the bill another way."],
  auth: ["Email account refused the sign-in", "The email account refused SoleSync's sign-in, so nothing was sent. Tell the shop owner."],
  connection: ["Email server not reached", "The email server could not be reached, so nothing was sent. Try again in a minute."],
  temporary: ["Email server busy", "The email server is busy or has reached its sending limit. Try again later."],
  rejected: ["Address refused", "The email server refused this address. Check it and try again."],
  unknown: ["Not sent", "The email could not be sent. Try again."],
};

export type EmailOutcome = { ok: boolean; message: string; field?: "email" };
const SENT = (to: string) => ({ ok: true, message: `Sent. The mail server accepted it for ${to}. If it does not arrive in a few minutes, ask the customer to look in spam.` });

export async function emailReceipt(ctx: WorkspaceContext, actor: Actor, input: { kind: "sale" | "return"; id: string; email: string; format: ReceiptFormat; language: ReceiptLanguage; requestKey: string }): Promise<EmailOutcome> {
  const loaded = await loadForMember(ctx, input.kind, input.id);
  if (!loaded) return { ok: false, message: "This bill was not found, or you do not have access to it." };
  const shopId = ctx.shop.id;
  const recipient = maskAddress(input.email);
  const recipientKey = createHash("sha256").update(`${String(shopId)}:${input.email}`).digest("hex").slice(0, 32);

  const earlier = await ReceiptDelivery.findOne({ shopId, requestKey: input.requestKey }).lean();
  if (earlier) {
    if (earlier.status === "email_accepted") return SENT(recipient);
    if (earlier.status === "email_sending") return Date.now() - earlier.createdAt.getTime() < STALE_MS ? { ok: false, message: "This email is still being sent. Look at the bill's history in a moment." } : { ok: false, message: "We don't know whether this email left. Ask the customer, or close this and send it again." };
    return { ok: false, message: "This attempt has finished. Press Send again to make a new one." };
  }
  const again = await ReceiptDelivery.exists({ shopId, docId: loaded.ref.docId, recipientKey, status: { $in: ["email_accepted", "email_sending"] }, createdAt: { $gt: new Date(Date.now() - REPEAT_MS) } });
  if (again) return { ok: false, message: "This bill was sent to that address moments ago. To send it once more, wait half a minute." };
  const limit = await rateLimit("receipt-email", `${String(shopId)}:${input.email}`);
  if (!limit.ok) return { ok: false, message: retryMessage(limit.retryAfterSeconds) };

  const shop = await receiptShop(shopId);
  const link = await linkFor(loaded, shop, actor);
  const url = link.status === "active" ? link.url : null;
  const doc = describe(loaded, shop, { lang: input.language, url });
  const pdf = await receiptPdf(doc, input.format, await loadLogo(doc.shop.logoUrl));
  const attached = pdf.length <= MAX_ATTACHMENT;
  const expires = link.status === "active" ? link.expiresAt.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: shop.timeZone }) : "";
  const mail = message(doc, { accent: /^#[0-9a-f]{6}$/i.test(shop.accent) ? shop.accent : DEFAULT_ACCENT, url, expires, attached });

  let id;
  try {
    id = (await ReceiptDelivery.create(deliveryRow(loaded.ref, actor, { method: "email", status: "email_sending", recipient, recipientKey, requestKey: input.requestKey })))._id;
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return { ok: false, message: "This email is already being sent." };
    throw error;
  }
  const settle = (status: "email_accepted" | "email_printed" | "email_failed", detail = "") => ReceiptDelivery.updateOne({ _id: id }, { status, detail }).catch((e) => console.error("[receipts] email history not updated", (e as Error).name));
  try {
    const r = await sendEmail({
      to: input.email,
      subject: oneLine(mail.subject),
      text: mail.text,
      html: mail.html,
      fromName: `${oneLine(shop.name).slice(0, 60)} via SoleSync`,
      ...(shop.settings.showContact && shop.email ? { replyTo: shop.email } : {}),
      ...(attached ? { attachments: [{ filename: receiptFileName(doc.shop.name, doc.number), content: pdf, contentType: "application/pdf" }] } : {}),
      allowRepeat: true,
    });
    if (r.status === "printed") {
      await settle("email_printed");
      return { ok: true, message: "Email is not set up here, so it was shown in the server console and not sent (development only)." };
    }
    await settle("email_accepted");
    return SENT(input.email);
  } catch (error) {
    const kind = error instanceof EmailError ? error.kind : "unknown";
    if (!(error instanceof EmailError)) console.error("[receipts] email", (error as Error).name);
    await settle("email_failed", FAILURES[kind][0]);
    return { ok: false, message: FAILURES[kind][1], ...(kind === "rejected" ? { field: "email" as const } : {}) };
  }
}
