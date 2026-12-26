import type { ReceiptFormat, ReceiptLanguage } from "@/lib/receipts/settings";

/** Browser side of printing and downloading. The browser's own print window does the printing. */

export type ReceiptTarget = { slug: string; kind: "sale" | "return"; id: string };
export type Paper = { format?: ReceiptFormat; lang?: ReceiptLanguage };

export function receiptUrl(t: ReceiptTarget, what: "print" | "pdf", o: Paper & { view?: "page"; auto?: "1" } = {}) {
  const q = new URLSearchParams(Object.entries(o).filter(([, v]) => v) as [string, string][]).toString();
  return `/api/w/${t.slug}/receipts/${t.kind}/${t.id}/${what}${q ? `?${q}` : ""}`;
}

/** Phones and tablets cannot print a frame reliably, so there the document opens in its own tab, which prints itself. */
export const usesOwnTab = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export async function printReceipt(t: ReceiptTarget, paper: Paper, host: HTMLElement) {
  if (usesOwnTab()) {
    // Opened within the tap itself, or the browser would block it.
    if (!window.open(receiptUrl(t, "print", { ...paper, view: "page", auto: "1" }), "_blank")) throw new Error("The browser blocked the print page. Allow pop-ups for SoleSync, then try again.");
    return;
  }
  await printFrame(receiptUrl(t, "print", paper), "Bill to print", host);
}

/** Loads a printable page into a frame off the screen and opens the print window for that frame alone. */
export async function printFrame(url: string, title: string, host: HTMLElement) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`${title.split(" ")[0]} could not be loaded for printing. Try again.`);
  const html = await res.text();
  const frame = document.createElement("iframe");
  frame.title = title;
  frame.tabIndex = -1;
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0";
  await new Promise<void>((resolve) => {
    frame.onload = () => resolve();
    frame.srcdoc = html;
    host.replaceChildren(frame);
  });
  const view = frame.contentWindow as (Window & { receiptReady?: Promise<unknown>; labelsReady?: Promise<unknown> }) | null;
  if (!view) throw new Error("The print window could not be opened.");
  await (view.receiptReady ?? view.labelsReady);
  view.focus();
  view.print();
}

export async function fetchReceiptPdf(t: ReceiptTarget, paper: Paper, name: string) {
  const res = await fetch(receiptUrl(t, "pdf", paper), { cache: "no-store" });
  if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? "The PDF could not be made. Try again.");
  const fromServer = /filename="([\w.-]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1];
  return new File([await res.blob()], fromServer ?? name, { type: "application/pdf" });
}

export function saveFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Whether this browser can hand a PDF file to other apps. */
export function canShareFiles() {
  try {
    return typeof navigator.canShare === "function" && navigator.canShare({ files: [new File(["%PDF-"], "bill.pdf", { type: "application/pdf" })] });
  } catch {
    return false;
  }
}
