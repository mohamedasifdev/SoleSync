import { amount, plainAmount, type DocLine, type DocRow, type ReceiptDoc } from "./model";
import type { ReceiptFormat } from "./settings";

/**
 * A receipt as a complete, self-contained HTML document: what the browser
 * prints and what the previews show. It holds the document and nothing else,
 * so no part of the app can end up on paper.
 *
 * Pure string building with every value escaped. Safe on the client, where the
 * settings page draws its live preview with it.
 */

const esc = (v: string | number) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const lines = (v: string) => esc(v.trim()).replace(/\r?\n/g, "<br>");
const when = (cond: unknown, html: string) => (cond ? html : "");

/** Paper widths, and the part of the roll a thermal head can reach. */
export const ROLL = { "58mm": { page: 58, body: 48 }, "80mm": { page: 80, body: 72 } } as const;
/** Logo heights in millimetres. */
export const LOGO_MM = { thermal: { small: 9, medium: 13, large: 18 }, a4: { small: 12, medium: 18, large: 25 } } as const;
export const QR_MM = { "58mm": 28, "80mm": 30, a4: 26 } as const;

const FONTS = ["Plus Jakarta Sans:PlusJakartaSans", "Noto Sans Tamil:NotoSansTamil"]
  .flatMap((f) => {
    const [family, file] = f.split(":");
    return ["Regular:400", "Bold:700"].map((w) => {
      const [name, weight] = w.split(":");
      return `@font-face{font-family:"${family}";font-weight:${weight};src:url(/fonts/${file}-${name}.woff2) format("woff2")}`;
    });
  })
  .join("");

const BASE = `${FONTS}
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-text-size-adjust:100%}
body{font-family:"Plus Jakarta Sans","Noto Sans Tamil",sans-serif;font-variant-numeric:tabular-nums;color:#000;background:#fff}
h1,h2{font-size:inherit}
table{border-collapse:collapse;width:100%}
.n{text-align:right;white-space:nowrap}
.kv{display:flex;justify-content:space-between;gap:2mm}
.kv>:last-child{text-align:right;overflow-wrap:anywhere}
.qr svg{display:block;margin:0 auto;shape-rendering:crispEdges}
`;

const qrSvg = (doc: ReceiptDoc, mm: number) => {
  const q = doc.qr!;
  // Four modules of white on every side: scanners need the quiet zone.
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(doc.labels.scan)}" width="${mm}mm" height="${mm}mm" viewBox="-4 -4 ${q.size + 8} ${q.size + 8}"><path fill="#000" d="${q.path}"/></svg>`;
};
const logo = (doc: ReceiptDoc, mm: number) => when(doc.shop.logoUrl, `<img class="logo" alt="" src="${esc(doc.shop.logoUrl ?? "")}" style="max-height:${mm}mm">`);
// Amounts and bill numbers stay in one piece; the label beside them wraps instead.
const kv = (r: DocRow, cls = "") => `<div class="kv${cls && ` ${cls}`}"><span>${esc(r.label)}</span><span${/^\S{1,20}$/.test(r.value) ? ' class="n"' : ""}>${esc(r.value)}</span></div>`;

// --- Thermal rolls ------------------------------------------------------------------

const THERMAL = (f: "58mm" | "80mm") => `
.r{width:${ROLL[f].body}mm;margin:0 auto;padding:2mm 0 3mm;font-size:${f === "58mm" ? "8pt" : "8.75pt"};line-height:1.35;overflow-wrap:anywhere}
.c{text-align:center}
.logo{display:block;margin:0 auto 1.5mm;max-width:80%;object-fit:contain;filter:grayscale(1)}
.name{font-size:${f === "58mm" ? "11.5pt" : "14pt"};font-weight:700;line-height:1.2}
.title{font-weight:700;font-size:1.12em}
.s{border-top:.35mm solid #000;margin-top:1.8mm;padding-top:1.8mm}
.line{break-inside:avoid;margin-top:1.4mm}
.line:first-of-type{margin-top:0}
.line b{display:block}
.head{font-weight:700}
.grand{font-size:${f === "58mm" ? "11.5pt" : "13.5pt"};font-weight:700;border-top:.35mm solid #000;margin-top:1.2mm;padding-top:1mm}
.void{border:.7mm solid #000;font-size:15pt;font-weight:700;text-align:center;padding:1mm;margin:1.5mm 0}
.tax{font-size:.92em}
.tax th{font-weight:700;text-align:right}
.tax th:first-child,.tax td:first-child{text-align:left}
.k{break-inside:avoid}
.p{font-size:.92em}
`;

function thermalLine(l: DocLine, doc: ReceiptDoc, wide: boolean) {
  const qty = l.unitPaise === null ? `${l.quantity} ${l.quantity === 1 ? doc.labels.pair : doc.labels.pairs}` : `${l.quantity} × ${amount(l.unitPaise)}`;
  const tax = doc.supply === "none" ? "" : [l.hsn && `HSN ${l.hsn}`, `GST ${l.rate}%`].filter(Boolean).join(", ");
  const total = plainAmount(l.totalPaise);
  return `<div class="line"><b>${esc(l.name)}</b>${when(l.detail, `<div>${esc(l.detail)}</div>`)}${
    wide && tax
      ? `<div class="kv"><span>${esc(qty)}, ${esc(tax)}</span><span>${esc(total)}</span></div>`
      : `${when(tax, `<div>${esc(tax)}</div>`)}<div class="kv"><span>${esc(qty)}</span><span>${esc(total)}</span></div>`
  }${when(l.discountPaise, `<div>${esc(doc.labels.discount)} ${esc(amount(-l.discountPaise))}</div>`)}${when(l.note, `<div>${esc(l.note)}</div>`)}</div>`;
}

function thermalTaxes(doc: ReceiptDoc, wide: boolean) {
  if (!doc.taxes.length) return "";
  const L = doc.labels;
  const inter = doc.supply === "inter";
  const body = wide
    ? `<table class="tax"><tr><th>${esc(L.rate)}</th><th>${esc(L.taxable)}</th>${inter ? "<th>IGST</th>" : "<th>CGST</th><th>SGST</th>"}</tr>${doc.taxes
        .map((t) => `<tr><td>${t.rate}%${t.hsn ? ` (${esc(t.hsn)})` : ""}</td><td class="n">${plainAmount(t.taxablePaise)}</td>${inter ? `<td class="n">${plainAmount(t.igstPaise)}</td>` : `<td class="n">${plainAmount(t.cgstPaise)}</td><td class="n">${plainAmount(t.sgstPaise)}</td>`}</tr>`)
        .join("")}</table>`
    : doc.taxes
        .map((t) => `<div class="kv"><span>${plainAmount(t.taxablePaise)} × ${t.rate}%</span><span class="n">${inter ? `IGST ${plainAmount(t.igstPaise)}` : `CGST ${plainAmount(t.cgstPaise)}<br>SGST ${plainAmount(t.sgstPaise)}`}</span></div>`)
        .join("");
  return `<div class="s k"><div class="head">${esc(L.gstSummary)}</div>${body}</div>`;
}

function thermal(doc: ReceiptDoc, f: "58mm" | "80mm") {
  const wide = f === "80mm";
  const { shop, labels: L } = doc;
  return `<main class="r">
<header class="c">${logo(doc, LOGO_MM.thermal[shop.logoSize])}<h1 class="name">${esc(shop.name)}</h1>
${when(shop.branch, `<div>${esc(shop.branch)}</div>`)}<div>${esc(shop.address)}</div>${shop.contact.map((c) => `<div>${esc(c)}</div>`).join("")}
${when(shop.gstin, `<div>GSTIN ${esc(shop.gstin)}</div>`)}${when(shop.state, `<div>${esc(L.state)}: ${esc(shop.state)}</div>`)}</header>
<div class="s"><div class="c title">${esc(doc.title)}</div>${when(doc.kind === "return" && doc.subtitle, `<div class="c">${esc(doc.subtitle)}</div>`)}
${when(doc.banner, `<div class="void">${esc(doc.banner)}</div>`)}${doc.facts.map((r) => kv(r)).join("")}</div>
${doc.party ? `<div class="s"><div>${esc(L.billTo)}: <b>${esc(doc.party.name)}</b></div>${doc.party.rows.map((r) => `<div>${lines(r)}</div>`).join("")}</div>` : ""}
${doc.groups.map((g) => `<section class="s">${when(g.heading, `<div class="head">${esc(g.heading)}</div>`)}${g.lines.map((l) => thermalLine(l, doc, wide)).join("")}</section>`).join("")}
<div class="s k">${doc.totals.map((r) => kv(r)).join("")}${kv(doc.grand, "grand")}${doc.settle.map((r) => kv(r)).join("")}</div>
${thermalTaxes(doc, wide)}
<div class="s k"><div class="head">${esc(doc.payHeading)}</div>${doc.payments.map((r) => kv(r)).join("")}${when(doc.status, `<div>${esc(doc.status)}</div>`)}</div>
${when(doc.later.length, `<div class="s k"><div class="head">${esc(L.later)}</div>${doc.later.map((r) => kv(r)).join("")}</div>`)}
${doc.statutory.map((t) => `<div class="s p">${esc(t)}</div>`).join("")}
${when(doc.policy, `<div class="s p"><div class="head">${esc(L.policy)}</div>${lines(doc.policy)}</div>`)}
<footer class="s c k">${when(doc.qr, `<div class="qr">${doc.qr ? qrSvg(doc, QR_MM[f]) : ""}<div class="p">${esc(L.scan)}</div></div>`)}
<div class="head" style="margin-top:1mm">${lines(doc.thanks)}</div>${when(doc.footer, `<div>${lines(doc.footer)}</div>`)}<div class="p" style="margin-top:1mm">Powered by SoleSync</div></footer>
</main>`;
}

// --- A4 -----------------------------------------------------------------------------

const A4 = `
.r{font-size:9pt;line-height:1.45;color:#0f1f18;overflow-wrap:anywhere}
.top{display:flex;justify-content:space-between;gap:10mm;align-items:flex-start;padding-bottom:5mm;border-bottom:.6mm solid #0c3427}
.logo{display:block;margin-bottom:2mm;max-width:60mm;object-fit:contain}
.name{font-size:16pt;font-weight:700;line-height:1.2;color:#0c3427}
.title{font-size:15pt;font-weight:700;color:#0c3427;line-height:1.2}
.who{max-width:92mm}
.doc{text-align:right;max-width:90mm}
.void{display:inline-block;border:.7mm solid #0f1f18;font-size:13pt;font-weight:700;padding:.5mm 3mm;margin-top:2mm}
.mark{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;font-size:64pt;font-weight:700;color:#0f1f18;opacity:.08;transform:rotate(-30deg);pointer-events:none}
.info{display:grid;grid-template-columns:1fr 1fr;gap:10mm;padding:4mm 0 5mm}
.facts{display:grid;grid-template-columns:auto 1fr;gap:.6mm 5mm;align-content:start}
.facts dt,.soft{color:#3d4f47}
.facts dd{font-weight:700}
.head{font-weight:700;color:#0c3427}
.items{font-size:8.25pt;overflow-wrap:normal}
.items td:nth-child(2){overflow-wrap:anywhere}
.items th{font-weight:700;text-align:left;vertical-align:bottom;border-bottom:.3mm solid #0c3427;padding:1.4mm 1.2mm}
.items td{vertical-align:top;border-bottom:.15mm solid #b9c9c1;padding:1.6mm 1.2mm}
.items th.n{text-align:right;white-space:normal}
.items tr,.k{break-inside:avoid}
.items th:first-child,.items td:first-child{padding-left:0}
.items th:last-child,.items td:last-child{padding-right:0}
.items b{font-size:9pt}
.group td{border:0;padding-top:4mm;font-weight:700;color:#0c3427;font-size:9pt}
.sum{display:grid;grid-template-columns:1fr 72mm;gap:12mm;margin-top:5mm}
.grand{font-size:13pt;font-weight:700;border-top:.4mm solid #0c3427;border-bottom:.4mm solid #0c3427;margin:1.5mm 0;padding:1.5mm 0}
.end{display:grid;grid-template-columns:1fr 60mm;gap:12mm;margin-top:7mm;align-items:end}
.sign{text-align:right}
.sign div:last-child{margin-top:14mm;border-top:.2mm solid #0f1f18;padding-top:1mm}
.foot{display:flex;gap:6mm;align-items:center}
.note{margin-top:4mm}
.note:first-child{margin-top:0}
`;

function a4(doc: ReceiptDoc) {
  const { shop, labels: L } = doc;
  const inter = doc.supply === "inter";
  const gst = doc.supply !== "none";
  const priced = doc.groups.some((g) => g.lines.some((l) => l.unitPaise !== null));
  const discounted = doc.groups.some((g) => g.lines.some((l) => l.discountPaise));
  let n = 0;
  const head = ["#", L.item, ...(gst ? ["HSN"] : []), L.qty, ...(priced ? [doc.priceIncludesTax ? L.priceWithTax : L.price] : []), ...(discounted ? [L.discount] : []), ...(gst ? [L.taxable, L.gst] : []), L.amount];
  const left = gst ? 3 : 2;
  const row = (l: DocLine) => {
    n += 1;
    const tax = inter ? `IGST ${l.rate}%<br>${plainAmount(l.igstPaise)}` : `CGST ${l.rate / 2}% ${plainAmount(l.cgstPaise)}<br>SGST ${l.rate / 2}% ${plainAmount(l.sgstPaise)}`;
    return `<tr><td>${n}</td><td><b>${esc(l.name)}</b>${when(l.detail, `<div class="soft">${esc(l.detail)}</div>`)}${when(l.note, `<div>${esc(l.note)}</div>`)}</td>${gst ? `<td>${esc(l.hsn || "—")}</td>` : ""}<td class="n">${l.quantity}</td>${priced ? `<td class="n">${l.unitPaise === null ? "" : plainAmount(l.unitPaise)}</td>` : ""}${discounted ? `<td class="n">${l.discountPaise ? plainAmount(l.discountPaise) : "—"}</td>` : ""}${gst ? `<td class="n">${plainAmount(l.taxablePaise)}</td><td class="n">${tax}</td>` : ""}<td class="n"><b>${plainAmount(l.totalPaise)}</b></td></tr>`;
  };
  const taxes = doc.taxes.length
    ? `<div class="head">${esc(L.gstSummary)}</div><table class="items" style="margin-top:1mm"><thead><tr><th>HSN</th><th class="n">${esc(L.rate)}</th><th class="n">${esc(L.taxable)}</th>${inter ? `<th class="n">IGST</th>` : `<th class="n">CGST</th><th class="n">SGST</th>`}</tr></thead><tbody>${doc.taxes
        .map((t) => `<tr><td>${esc(t.hsn || "—")}</td><td class="n">${t.rate}%</td><td class="n">${plainAmount(t.taxablePaise)}</td>${inter ? `<td class="n">${plainAmount(t.igstPaise)}</td>` : `<td class="n">${plainAmount(t.cgstPaise)}</td><td class="n">${plainAmount(t.sgstPaise)}</td>`}</tr>`)
        .join("")}</tbody></table>`
    : "";
  return `${when(doc.banner, `<div class="mark" aria-hidden="true">${esc(doc.banner)}</div>`)}<main class="r">
<header class="top"><div class="who">${logo(doc, LOGO_MM.a4[shop.logoSize])}<h1 class="name">${esc(shop.name)}</h1>${when(shop.branch, `<div>${esc(shop.branch)}</div>`)}<div>${esc(shop.address)}</div>${when(shop.contact.length, `<div>${shop.contact.map(esc).join(", ")}</div>`)}${when(shop.gstin, `<div><b>GSTIN ${esc(shop.gstin)}</b></div>`)}${when(shop.state, `<div>${esc(L.state)}: ${esc(shop.state)}</div>`)}</div>
<div class="doc"><h2 class="title">${esc(doc.title)}</h2>${when(doc.subtitle, `<div class="soft">${esc(doc.subtitle)}</div>`)}${when(doc.banner, `<div class="void">${esc(doc.banner)}</div>`)}</div></header>
<div class="info"><dl class="facts">${[...doc.facts, ...doc.moreFacts].map((r) => `<dt>${esc(r.label)}</dt><dd>${esc(r.value)}</dd>`).join("")}</dl>
<div>${doc.party ? `<div class="soft">${esc(L.billTo)}</div><div><b>${esc(doc.party.name)}</b></div>${doc.party.rows.map((r) => `<div>${lines(r)}</div>`).join("")}` : ""}</div></div>
<table class="items"><thead><tr>${head.map((h, i) => `<th${i >= left ? ' class="n"' : ""}>${esc(h)}</th>`).join("")}</tr></thead><tbody>
${doc.groups.map((g) => `${when(g.heading, `<tr class="group"><td colspan="${head.length}">${esc(g.heading)}</td></tr>`)}${g.lines.map(row).join("")}`).join("")}</tbody></table>
<div class="sum k"><div>${taxes}${doc.statutory.map((t) => `<p class="note"><b>${esc(t)}</b></p>`).join("")}${when(doc.policy, `<div class="note"><div class="head">${esc(L.policy)}</div><p>${lines(doc.policy)}</p></div>`)}</div><div>${doc.totals.map((r) => kv(r)).join("")}${kv(doc.grand, "grand")}${doc.settle.map((r) => kv(r)).join("")}
<div class="head" style="margin-top:3mm">${esc(doc.payHeading)}</div>${doc.payments.map((r) => kv(r)).join("")}${when(doc.status, `<div>${esc(doc.status)}</div>`)}
${when(doc.later.length, `<div class="head" style="margin-top:3mm">${esc(L.later)}</div>${doc.later.map((r) => kv(r)).join("")}`)}</div></div>
<div class="end k"><footer class="foot">${when(doc.qr, `<div class="qr">${doc.qr ? qrSvg(doc, QR_MM.a4) : ""}</div>`)}<div>${when(doc.qr, `<div>${esc(L.scan)}</div>`)}<div class="head">${lines(doc.thanks)}</div>${when(doc.footer, `<div>${lines(doc.footer)}</div>`)}<div class="soft">Powered by SoleSync</div></div></footer>
${when(doc.signature, `<div class="sign"><div>${esc(L.forShop)} ${esc(shop.name)}</div><div>${esc(L.signatory)}</div></div>`)}</div>
</main>`;
}

// --- The page -----------------------------------------------------------------------

/**
 * Sets the paper size. A thermal roll has no fixed length, so the page is made
 * exactly as long as the receipt: no blank page after it, and no tail of empty
 * paper. Never shorter than wide, or the browser would turn it sideways.
 */
const SIZER = (f: ReceiptFormat, auto: boolean) => `
var img=[].slice.call(document.images).map(function(i){return(i.complete?Promise.resolve():new Promise(function(r){i.onload=i.onerror=r;setTimeout(r,5000)})).then(function(){if(!i.naturalWidth)i.remove()})});
window.receiptReady=Promise.all(img.concat(document.fonts?document.fonts.ready:0)).then(function(){${
  f === "a4"
    ? ""
    : `var h=Math.ceil(document.querySelector(".r").getBoundingClientRect().height*25.4/96)+2;document.getElementById("page").textContent="@page{size:${ROLL[f].page}mm "+Math.max(h,${ROLL[f].page + 1})+"mm;margin:0}";`
}});
var b=document.getElementById("go");if(b)b.onclick=function(){print()};
${auto ? "receiptReady.then(function(){setTimeout(function(){print()},150)});" : ""}`;

const SCREEN = (f: ReceiptFormat) => `@media screen{body.page{background:#e7f2ec;padding:16px 12px 48px}.page .bar{display:flex;gap:8px;align-items:center;justify-content:center;flex-wrap:wrap;margin:0 auto 16px;font-size:15px}
.bar a,.bar button{font:inherit;font-weight:700;border:0;border-radius:999px;min-height:44px;padding:10px 20px;background:#fff;color:#0c3427;text-decoration:none;cursor:pointer}.bar button,.bar a[aria-current]{background:#0c3427;color:#fff}
.page .r{background:#fff;box-shadow:0 8px 24px -8px rgb(12 52 39/.25)${f === "a4" ? ";width:210mm;min-height:297mm;margin:0 auto;padding:12mm" : `;box-sizing:content-box;padding:3mm ${(ROLL[f].page - ROLL[f].body) / 2}mm`}}.page .sheet{overflow-x:auto}}
@media print{.bar{display:none}}`;

export type PageOptions = {
  /** A page of its own, with a print button; otherwise just the paper, for a frame. */
  bar?: { print: string; formats: { label: string; href: string; current: boolean }[] };
  auto?: boolean;
  /** Required by the content security policy of the served page. */
  nonce?: string;
};

export function renderReceipt(doc: ReceiptDoc, format: ReceiptFormat, o: PageOptions = {}) {
  const page = format === "a4" ? `@page{size:A4;margin:12mm 12mm 15mm;@bottom-right{content:"${esc(doc.number)}   " counter(page) " / " counter(pages);font:8pt sans-serif;color:#3d4f47}}` : `@page{size:${ROLL[format].page}mm 297mm;margin:0}`;
  const nonce = o.nonce ? ` nonce="${esc(o.nonce)}"` : "";
  const bar = o.bar
    ? `<nav class="bar">${o.bar.formats.map((f) => `<a href="${esc(f.href)}"${f.current ? ' aria-current="page"' : ""}>${esc(f.label)}</a>`).join("")}<button id="go" type="button">${esc(o.bar.print)}</button></nav>`
    : "";
  return `<!DOCTYPE html>
<html lang="${doc.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${esc(doc.number)}</title>
<style>${BASE}${format === "a4" ? A4 : THERMAL(format)}${o.bar ? SCREEN(format) : ""}</style><style id="page">${page}</style></head>
<body${o.bar ? ' class="page"' : ""}>${bar}<div class="sheet">${format === "a4" ? a4(doc) : thermal(doc, format)}</div><script${nonce}>${SIZER(format, Boolean(o.auto))}</script></body></html>`;
}
