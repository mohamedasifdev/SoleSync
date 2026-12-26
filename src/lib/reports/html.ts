import { isNumber, show } from "./format";
import type { Head, Report } from "./types";

/** A report as a plain page for the browser's print window. Pure string building; every value is escaped. */

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const PRINT_ROWS = 3_000;

const FONTS = ["Regular:400", "Bold:700"]
  .flatMap((w) => {
    const [name, weight] = w.split(":");
    return [["Plus Jakarta Sans", "PlusJakartaSans"], ["Noto Sans Tamil", "NotoSansTamil"]].map(([family, file]) => `@font-face{font-family:"${family}";font-weight:${weight};src:url(/fonts/${file}-${name}.woff2) format("woff2")}`);
  })
  .join("");

const CSS = `${FONTS}
@page{size:A4 landscape;margin:12mm}
*{box-sizing:border-box;margin:0;padding:0}
body{font:9pt/1.4 "Plus Jakarta Sans","Noto Sans Tamil",sans-serif;font-variant-numeric:tabular-nums;color:#000;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
header{display:flex;justify-content:space-between;gap:10mm;padding-bottom:3mm;border-bottom:1.5pt solid #0c3427;margin-bottom:4mm}
header>div:last-child{text-align:right}
h1{font-size:15pt;line-height:1.2;color:#0c3427}h2{font-size:13pt;line-height:1.25}h3{font-size:11pt;color:#0c3427;break-after:avoid;margin-bottom:1mm}
header img{display:block;max-width:45mm;max-height:14mm;object-fit:contain;margin-bottom:2mm}
.s{color:#3d4f47;font-size:8pt}
dl{display:grid;grid-template-columns:repeat(6,1fr);gap:3mm;margin-bottom:5mm}
dl div{break-inside:avoid}dt{font-size:7.5pt;color:#3d4f47}dd{font-size:11pt;font-weight:700}dd+dd{font-size:7pt;font-weight:400;color:#3d4f47}
section{margin-bottom:6mm}
ul{padding-left:4mm;font-size:8pt;color:#3d4f47}
table{width:100%;border-collapse:collapse;font-size:8pt}
table.wide{font-size:6.5pt}
thead{display:table-header-group}tr{break-inside:avoid}
th{background:#e6f4ec;color:#0c3427;text-align:left;vertical-align:top;padding:1mm 1.5mm}
td{padding:.8mm 1.5mm;border-bottom:.4pt solid #b9c9c1;vertical-align:top}
.n{text-align:right}td.n,td.k{white-space:nowrap}
tr.t td{font-weight:700;border-top:1pt solid #0c3427;border-bottom:0}
footer{color:#3d4f47;font-size:7.5pt;border-top:.4pt solid #b9c9c1;padding-top:2mm}
.bar{position:sticky;top:0;display:flex;gap:12px;align-items:center;justify-content:space-between;padding:12px 16px;background:#0c3427;color:#fff;font-weight:700;font-size:15px}
.bar button{height:44px;padding:0 20px;border:0;border-radius:22px;background:#2fbf7b;color:#072319;font:inherit}
@media screen{body.page{background:#e7f2ec}body.page main{max-width:297mm;margin:16px auto;background:#fff;padding:12mm;overflow-x:auto}}
@media screen and (max-width:700px){dl{grid-template-columns:repeat(2,1fr)}header{flex-wrap:wrap}}
@media print{.bar{display:none}}`;

export function reportDocument(report: Report, head: Head, logoUrl: string | null, o: { nonce: string; page: boolean; auto: boolean }) {
  const list = (title: string, items: string[]) => (items.length ? `<section><h3>${title}</h3><ul>${items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></section>` : "");
  let left = PRINT_ROWS;
  const tables = report.tables.map((t) => {
    const rows = t.rows.slice(0, left);
    left -= rows.length;
    const total = t.total ?? t.rows.length;
    const kind = (i: number) => (isNumber(t.columns[i].type) ? ' class="n"' : t.columns[i].type === "text" ? "" : ' class="k"');
    const body = rows.map((r) => `<tr>${t.columns.map((c, i) => `<td${kind(i)}>${esc(show(r.cells[c.key], c.type))}</td>`).join("")}</tr>`).join("");
    const foot = t.totals ? `<tr class="t">${t.columns.map((c, i) => `<td${kind(i)}>${i === 0 ? "Total" : t.totals![c.key] === undefined ? "" : esc(show(t.totals![c.key], c.type))}</td>`).join("")}</tr>` : "";
    return `<section><h3>${esc(t.title)}</h3>${t.note ? `<p class="s">${esc(t.note)}</p>` : ""}${rows.length ? `<table${t.columns.length > 11 ? ' class="wide"' : ""}><thead><tr>${t.columns.map((c, i) => `<th scope="col"${kind(i)}>${esc(c.label)}</th>`).join("")}</tr></thead><tbody>${body}${foot}</tbody></table>` : `<p class="s">${esc(t.empty ?? "Nothing to show.")}</p>`}${rows.length < total ? `<p><b>This print holds the first ${rows.length.toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")} rows. Use Excel or CSV for all of them, or choose a shorter period.</b></p>` : ""}</section>`;
  });
  const about = [head.period, head.branch, head.compared && `Compared with ${head.compared}`, ...head.filters, `Made on ${head.generated}`].filter(Boolean);
  const script = `const ready=Promise.all([document.fonts.load('400 10px "Plus Jakarta Sans"'),document.fonts.load('700 10px "Plus Jakarta Sans"'),...[...document.images].map(i=>i.complete?0:new Promise(r=>{i.onload=i.onerror=r;setTimeout(r,5000)}))]).catch(()=>{});window.receiptReady=ready;const b=document.getElementById("go");if(b)b.onclick=()=>ready.then(()=>print());${o.auto ? "ready.then(()=>print());" : ""}`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${esc(`${head.title}, ${head.period}`)}</title><style>${CSS}</style></head>
<body${o.page ? ' class="page"' : ""}>${o.page ? `<div class="bar"><span>${esc(head.title)}</span><button id="go" type="button">Print</button></div>` : ""}<main>
<header><div>${logoUrl ? `<img alt="" src="${esc(logoUrl)}">` : ""}<h1>${esc(head.shop)}</h1>${head.gstin ? `<p class="s">GSTIN ${esc(head.gstin)}</p>` : ""}</div><div><h2>${esc(head.title)}</h2>${about.map((a) => `<p class="s">${esc(a as string)}</p>`).join("")}</div></header>
${report.metrics.length ? `<dl>${report.metrics.map((m) => `<div><dt>${esc(m.label)}</dt><dd>${esc(show(m.value, m.type))}</dd>${m.previous !== undefined && m.previous !== null ? `<dd>before: ${esc(show(m.previous, m.type))}</dd>` : ""}</div>`).join("")}</dl>` : ""}
${list("Please note", report.warnings)}${tables.join("")}${list("How to read this", report.notes)}
<footer>Powered by SoleSync</footer></main><script nonce="${esc(o.nonce)}">${script}</script></body></html>`;
}
