"use client";

import { ArrowLeft, Check, Copy, Download, FileText, Loader2, Mail, MessageCircle, Printer, QrCode, Share2 } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { changeLinkAction, emailReceiptAction, receiptEventAction, receiptOptionsAction, type ReceiptOptions } from "@/app/actions/receipts";
import { newRequestKey } from "@/components/inventory/kit";
import { SubmitButton } from "@/components/purchases/controls";
import { Notice, TextInput, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { RECEIPT_FORMATS, RECEIPT_LANGUAGES, type ReceiptAction, type ReceiptFormat, type ReceiptLanguage } from "@/lib/receipts/settings";
import { whatsappNumber, whatsappUrl } from "@/lib/receipts/share";
import { canShareFiles, fetchReceiptPdf, printReceipt, saveFile, type ReceiptTarget } from "./print";

type Panel = "home" | "whatsapp" | "email" | "qr";
type Result = { ok: boolean; message: string } | null;
export type ReceiptDefaults = { action: ReceiptAction; format: ReceiptFormat; language: ReceiptLanguage };

const OFFLINE = "We couldn't reach the server. Check your connection and try again.";
const big = "h-12 justify-center text-sm sm:text-base";

/**
 * Every way to hand over one bill. Nothing here can change the bill: whatever
 * fails, the sale stays saved and can be shared again.
 */
export function ReceiptActions({ target, defaults, focusFirst, onPaper }: { target: ReceiptTarget; defaults: ReceiptDefaults; focusFirst?: boolean; onPaper?: (p: { format: ReceiptFormat; lang: ReceiptLanguage }) => void }) {
  const [panel, setPanel] = useState<Panel>("home");
  const [format, setFormat] = useState(defaults.format);
  const [lang, setLang] = useState(defaults.language);
  const [options, setOptions] = useState<ReceiptOptions | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState<"print" | "pdf" | null>(null);
  const [result, setResult] = useState<Result>(null);
  const [tries, setTries] = useState(0);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const { slug, kind, id } = target;

  useEffect(() => {
    let current = true;
    receiptOptionsAction(slug, { kind, id })
      .then((r) => {
        if (!current) return;
        if (r.ok) setOptions(r);
        else setProblem(r.message);
      })
      .catch(() => current && setProblem(OFFLINE));
    return () => {
      current = false;
    };
  }, [slug, kind, id, tries]);

  const paper = (part: { format?: ReceiptFormat; lang?: ReceiptLanguage }) => {
    if (part.format) setFormat(part.format);
    if (part.lang) setLang(part.lang);
    onPaper?.({ format, lang, ...part });
  };
  const note = (event: "print_opened" | "whatsapp_opened" | "file_shared", extra: { mobile?: string; format?: ReceiptFormat } = {}) => void receiptEventAction(slug, { kind, id, event, ...extra }).catch(() => undefined);
  const attempt = async (what: "print" | "pdf", run: () => Promise<Result>) => {
    setBusy(what);
    setResult(null);
    try {
      setResult(await run());
    } catch (e) {
      setResult({ ok: false, message: e instanceof TypeError ? OFFLINE : (e as Error).message });
    }
    setBusy(null);
  };
  const print = () =>
    attempt("print", async () => {
      await printReceipt(target, { format, lang }, host ?? document.body);
      note("print_opened", { format });
      return null;
    });
  const download = () =>
    attempt("pdf", async () => {
      const file = await fetchReceiptPdf(target, { format, lang }, options?.fileName ?? "bill.pdf");
      saveFile(file);
      return { ok: true, message: `${file.name} was made. Look in your downloads.` };
    });
  const open = (p: Panel) => {
    setResult(null);
    setPanel(p);
  };

  const buttons: { key: Exclude<ReceiptAction, "none">; label: string; icon: ReactNode; run: () => void }[] = [
    { key: "print", label: "Print bill", icon: busy === "print" ? <Loader2 className="size-5 animate-spin" aria-hidden="true" /> : <Printer className="size-5" aria-hidden="true" />, run: print },
    { key: "whatsapp", label: "WhatsApp", icon: <MessageCircle className="size-5" aria-hidden="true" />, run: () => open("whatsapp") },
    { key: "email", label: "Email", icon: <Mail className="size-5" aria-hidden="true" />, run: () => open("email") },
    { key: "qr", label: "QR code", icon: <QrCode className="size-5" aria-hidden="true" />, run: () => open("qr") },
    { key: "pdf", label: "Download PDF", icon: busy === "pdf" ? <Loader2 className="size-5 animate-spin" aria-hidden="true" /> : <Download className="size-5" aria-hidden="true" />, run: download },
  ];
  // The shop's preferred way comes first and widest; the others keep their order.
  const first = buttons.find((b) => b.key === defaults.action) ?? buttons[0];
  const rest = buttons.filter((b) => b !== first);

  const waiting = problem ? (
    <div className="grid justify-items-start gap-3">
      <Notice result={{ ok: false, message: problem }} />
      <button
        type="button"
        className={secondarySmall}
        onClick={() => {
          setProblem("");
          setTries((t) => t + 1);
        }}
      >
        Try again
      </button>
    </div>
  ) : (
    <p className="flex items-center gap-2 text-sm text-muted" role="status">
      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      Getting the bill ready
    </p>
  );

  return (
    <div className="min-w-0">
      <div ref={setHost} />
      {panel === "home" ? (
        <div className="grid grid-cols-1 gap-4">
          <div className="grid grid-cols-2 gap-2">
            <button type="button" autoFocus={focusFirst} disabled={busy !== null} onClick={first.run} className={cn(primarySmall, big, "col-span-2")}>
              {first.icon}
              {first.label}
            </button>
            {rest.map((b) => (
              <button key={b.key} type="button" disabled={busy !== null} onClick={b.run} className={cn(secondarySmall, big)}>
                {b.icon}
                {b.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
            <fieldset>
              <legend className="text-xs text-muted">Paper</legend>
              <div className="mt-1 flex rounded-xl bg-mint-50 p-1 ring-1 ring-line">
                {RECEIPT_FORMATS.map((f) => (
                  <label key={f.value} className={cn("flex h-10 cursor-pointer items-center rounded-lg px-3 text-sm font-semibold whitespace-nowrap has-focus-visible:outline-2 has-focus-visible:outline-mint-500", format === f.value ? "bg-forest-900 text-white" : "text-ink-soft hover:bg-white")}>
                    <input type="radio" name={`paper-${id}`} className="sr-only" checked={format === f.value} onChange={() => paper({ format: f.value })} />
                    {f.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="text-xs text-muted">
              Language
              <select value={lang} onChange={(e) => paper({ lang: e.target.value as ReceiptLanguage })} className="mt-1 block h-12 rounded-xl bg-white px-3 text-sm font-semibold text-ink ring-1 ring-line focus-visible:outline-2 focus-visible:outline-mint-500">
                {RECEIPT_LANGUAGES.map((l) => (
                  <option key={l.value} value={l.value}>
                    {l.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {result && <Notice result={result} />}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          <button type="button" onClick={() => open("home")} className="-ms-1 inline-flex min-h-11 items-center gap-1.5 justify-self-start rounded-lg px-1 text-sm font-semibold text-forest-800 hover:underline">
            <ArrowLeft className="size-4" aria-hidden="true" />
            All options
          </button>
          {!options ? (
            waiting
          ) : panel === "whatsapp" ? (
            <WhatsApp target={target} options={options} paper={{ format, lang }} note={note} />
          ) : panel === "email" ? (
            <Email target={target} options={options} lang={lang} />
          ) : (
            <Qr target={target} options={options} onChange={(link, message) => setOptions({ ...options, link, message })} />
          )}
        </div>
      )}
    </div>
  );
}

const shown = (digits: string) => (/^91\d{10}$/.test(digits) ? `+91 ${digits.slice(2, 7)} ${digits.slice(7)}` : `+${digits}`);

function WhatsApp({ target, options, paper, note }: { target: ReceiptTarget; options: ReceiptOptions; paper: { format: ReceiptFormat; lang: ReceiptLanguage }; note: (event: "whatsapp_opened" | "file_shared", extra?: { mobile?: string }) => void }) {
  const [mobile, setMobile] = useState(options.mobile);
  const [file, setFile] = useState<File | null>(null);
  const [shareable] = useState(canShareFiles);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const number = whatsappNumber(mobile);
  const { slug, kind, id } = target;
  const { format, lang } = paper;
  const { fileName } = options;

  // Phones only open the share sheet straight from a tap, so the file is made ready beforehand.
  useEffect(() => {
    if (!shareable) return;
    let current = true;
    fetchReceiptPdf({ slug, kind, id }, { format, lang }, fileName)
      .then((f) => current && setFile(f))
      .catch(() => current && setResult({ ok: false, message: "The PDF could not be made ready. You can still send the link." }));
    return () => {
      current = false;
    };
  }, [shareable, slug, kind, id, format, lang, fileName]);

  const share = async () => {
    if (!file) return;
    try {
      await navigator.share({ files: [file], title: options.number });
      note("file_shared");
      setResult({ ok: true, message: "The PDF was handed to the app you chose. Check there that it was sent." });
    } catch (e) {
      if ((e as Error).name !== "AbortError") setResult({ ok: false, message: "This device could not share the file. Download the PDF and attach it instead." });
    }
  };
  const download = async () => {
    setBusy(true);
    try {
      const f = await fetchReceiptPdf(target, paper, fileName);
      saveFile(f);
      setResult({ ok: true, message: `${f.name} was made. In WhatsApp, attach it from your downloads.` });
    } catch (e) {
      setResult({ ok: false, message: e instanceof TypeError ? OFFLINE : (e as Error).message });
    }
    setBusy(false);
  };
  const opened = () => {
    note("whatsapp_opened", number ? { mobile } : {});
    setResult({ ok: true, message: "WhatsApp was opened with the message typed in. Press send there." });
  };

  return (
    <div className="grid grid-cols-1 gap-4">
      <TextInput
        label="Customer's WhatsApp number"
        type="tel"
        inputMode="tel"
        autoComplete="off"
        value={mobile}
        onChange={(e) => {
          setResult(null);
          setMobile(e.target.value);
        }}
        placeholder="98765 43210"
        error={mobile.trim() && !number ? "Enter 10 digits, or + and the country code for a number outside India." : undefined}
        hint={number ? `Opens a chat with ${shown(number)}. The customer's saved number does not change.` : "Leave it empty to choose the contact in WhatsApp."}
      />
      <div>
        <p className="text-sm font-semibold text-ink">Message</p>
        <p className="mt-1.5 max-h-52 overflow-y-auto rounded-2xl rounded-ss-md bg-mint-100 px-4 py-3 text-sm break-words whitespace-pre-wrap text-ink">{options.message}</p>
        {options.link.status !== "active" && <p className="mt-1.5 text-xs text-muted">{options.link.status === "revoked" ? "The customer link of this bill is turned off, so the message has no link." : "Customer links are not set up, so the message has no link."}</p>}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {mobile.trim() && !number ? (
          <button type="button" disabled className={cn(primarySmall, big)}>
            <MessageCircle className="size-5" aria-hidden="true" />
            Open WhatsApp
          </button>
        ) : (
          <a href={whatsappUrl(number, options.message)} target="_blank" rel="noopener noreferrer" onClick={opened} className={cn(primarySmall, big)}>
            <MessageCircle className="size-5" aria-hidden="true" />
            Open WhatsApp
          </a>
        )}
        {shareable ? (
          <button type="button" onClick={share} disabled={!file} className={cn(secondarySmall, big)}>
            {file ? <Share2 className="size-5" aria-hidden="true" /> : <Loader2 className="size-5 animate-spin" aria-hidden="true" />}
            Share PDF file
          </button>
        ) : (
          <button type="button" onClick={download} disabled={busy} className={cn(secondarySmall, big)}>
            {busy ? <Loader2 className="size-5 animate-spin" aria-hidden="true" /> : <FileText className="size-5" aria-hidden="true" />}
            PDF to attach
          </button>
        )}
      </div>
      {result && <Notice result={result} />}
    </div>
  );
}

function Email({ target, options, lang }: { target: ReceiptTarget; options: ReceiptOptions; lang: ReceiptLanguage }) {
  const [email, setEmail] = useState(options.email);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const [error, setError] = useState<string>();
  // Kept until the server answers, so a retry after a lost connection cannot send the bill twice.
  const [requestKey, setKey] = useState(newRequestKey);
  const to = email.trim();
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    setResult(null);
    setError(undefined);
    try {
      const r = await emailReceiptAction(target.slug, { kind: target.kind, id: target.id, email: to, format: "a4", language: lang, requestKey });
      setKey(newRequestKey());
      if (r.fieldErrors?.email) setError(r.fieldErrors.email);
      else setResult({ ok: r.ok, message: r.message ?? "" });
    } catch {
      setResult({ ok: false, message: "We couldn't reach the server, so we don't know whether the email left. Press Send again: it will not go twice." });
    }
    setPending(false);
  };
  if (!options.emailReady) return <Notice result={{ ok: false, message: "Email is not set up for SoleSync yet. Share the bill another way." }} />;
  return (
    <form onSubmit={send} noValidate className="grid grid-cols-1 gap-4">
      <TextInput
        label="Send the bill to"
        type="email"
        inputMode="email"
        autoComplete="off"
        value={email}
        onChange={(e) => {
          setEmail(e.target.value);
          setError(undefined);
          setResult(null);
        }}
        placeholder="customer@example.com"
        error={error}
        hint={options.email && to === options.email ? "The customer's saved address. Check it with them before sending." : "Check the address with the customer. It is used once and not saved."}
      />
      <p className="text-sm text-ink-soft">
        {options.shopName} sends {options.number} as an A4 PDF{options.link.status === "active" ? ", with a link to view it online" : ""}.
      </p>
      <SubmitButton pending={pending} disabled={!to} className="h-12 min-w-0 justify-center text-base">
        <span className="truncate">{pending ? "Sending" : to ? `Send to ${to}` : "Send"}</span>
      </SubmitButton>
      {result && <Notice result={result} />}
    </form>
  );
}

function Qr({ target, options, onChange }: { target: ReceiptTarget; options: ReceiptOptions; onChange: (link: ReceiptOptions["link"], message: string) => void }) {
  const { link } = options;
  const [asking, setAsking] = useState<"revoke" | "replace" | null>(null);
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [result, setResult] = useState<Result>(null);
  const change = async (what: "revoke" | "replace") => {
    setPending(true);
    setResult(null);
    try {
      const r = await changeLinkAction(target.slug, { kind: target.kind, id: target.id, change: what });
      setResult({ ok: r.ok, message: r.message });
      if (r.ok) onChange(r.link, r.text);
    } catch {
      setResult({ ok: false, message: OFFLINE });
    }
    setPending(false);
    setAsking(null);
  };
  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setResult({ ok: false, message: "This browser did not allow copying." });
    }
  };
  if (link.status === "unavailable") return <Notice result={{ ok: false, message: "Customer links are not set up. Whoever runs SoleSync must set APP_URL to its public https address." }} />;
  return (
    <div className="grid grid-cols-1 gap-4">
      {link.status === "active" ? (
        <>
          <div className="rounded-3xl bg-white p-3 text-center ring-1 ring-line">
            <svg role="img" aria-label={`QR code that opens ${options.number}`} viewBox={`-4 -4 ${link.qr.size + 8} ${link.qr.size + 8}`} className="mx-auto w-full max-w-64" shapeRendering="crispEdges">
              <path d={link.qr.path} fill="#000" />
            </svg>
            <p className="pb-2 font-semibold text-ink">Ask the customer to scan this with their camera</p>
          </div>
          <p className="text-sm text-ink-soft">It opens {options.number} without a login, for anyone who has the link, until {new Date(link.expiresAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: options.timeZone })}.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => copy(link.url)} className={cn(secondarySmall, "h-11")}>
              {copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
              <span aria-live="polite">{copied ? "Copied" : "Copy link"}</span>
            </button>
            {options.canManageLink && !asking && (
              <>
                <button type="button" onClick={() => setAsking("replace")} className={cn(secondarySmall, "h-11")}>
                  Make a new link
                </button>
                <button type="button" onClick={() => setAsking("revoke")} className={cn(secondarySmall, "h-11 text-critical")}>
                  Turn off link
                </button>
              </>
            )}
          </div>
          {asking && (
            <div className="rounded-2xl bg-warning-soft p-4 text-sm text-ink" role="alertdialog" aria-label="Confirm">
              <p>{asking === "revoke" ? "The link and every printed QR code of this bill will stop opening." : "The current link and every printed QR code of this bill will stop opening. Give the customer the new one."}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <SubmitButton type="button" pending={pending} onClick={() => change(asking)}>
                  {asking === "revoke" ? "Turn off" : "Make new link"}
                </SubmitButton>
                <button type="button" autoFocus onClick={() => setAsking(null)} className={cn(secondarySmall, "h-11")}>
                  Keep as is
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="grid justify-items-start gap-3">
          <p className="text-sm text-ink-soft">The customer link of this bill was turned off. Printed QR codes and earlier messages no longer open it.</p>
          {options.canManageLink ? (
            <SubmitButton type="button" pending={pending} onClick={() => change("replace")}>
              Make a new link
            </SubmitButton>
          ) : (
            <p className="text-sm text-ink-soft">A manager or the owner can make a new one.</p>
          )}
        </div>
      )}
      {result && <Notice result={result} />}
    </div>
  );
}
