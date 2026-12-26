import { A4, type LabelDesign, type LabelSheet } from "./design";
import { layoutLabel, placeLabel, type LabelData, type LabelLayout } from "./layout";

/** Labels as SVG, for the preview and the browser's print window. Pure string building; every value is escaped. */

const esc = (v: string | number) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const n = (v: number) => String(Math.round(v * 10000) / 10000);

function marksSvg(l: LabelLayout, logoUrl: string | null) {
  return l.marks
    .map((m) => {
      if (m.t === "path") return `<path fill="#000" shape-rendering="crispEdges" transform="translate(${n(m.x)} ${n(m.y)}) scale(${n(m.sx)} ${n(m.sy)})" d="${m.d}"/>`;
      if (m.t === "logo") return logoUrl ? `<image href="${esc(logoUrl)}" x="${n(m.x)}" y="${n(m.y)}" width="${n(m.w)}" height="${n(m.h)}" preserveAspectRatio="xMinYMid meet" style="filter:grayscale(1)"/>` : "";
      return `<text x="${n(m.x)}" y="${n(m.y)}" font-size="${n(m.size)}"${m.bold ? ' font-weight="700"' : ""}${m.anchor === "start" ? "" : ` text-anchor="${m.anchor}"`}>${esc(m.text)}</text>`;
    })
    .join("");
}

/** One label as a standalone picture. */
export function labelSvg(l: LabelLayout, logoUrl: string | null, title: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(title)}" viewBox="0 0 ${n(l.width)} ${n(l.height)}" class="label-svg">${marksSvg(l, logoUrl)}</svg>`;
}

const FONTS = ["Plus Jakarta Sans:PlusJakartaSans", "Noto Sans Tamil:NotoSansTamil"]
  .flatMap((f) => {
    const [family, file] = f.split(":");
    return ["Regular:400", "Bold:700"].map((w) => {
      const [name, weight] = w.split(":");
      return `@font-face{font-family:"${family}";font-weight:${weight};src:url(/fonts/${file}-${name}.woff2) format("woff2")}`;
    });
  })
  .join("");

export type LabelJob = { title: string; design: LabelDesign; sheet: LabelSheet; start: number; logoUrl: string | null; lines: { copies: number; data: LabelData }[] };

/** One page of a job as a picture of the paper, for the preview; free and used-up places are outlined. */
export function sheetSvg(job: Omit<LabelJob, "title">, page: number, title: string) {
  const { design: d, sheet: s } = job;
  const cells = s.columns * s.rows;
  const total = job.lines.reduce((sum, l) => sum + l.copies, 0);
  const first = page * cells - (job.start - 1);
  const used = new Set<number>();
  let body = "";
  let from = 0;
  job.lines.forEach((l, i) => {
    for (let at = Math.max(from, first); at < Math.min(from + l.copies, first + cells); at++) {
      const p = placeLabel(at, d, s, job.start);
      used.add(i);
      body += `<use href="#s${i}" x="${n(p.x)}" y="${n(p.y)}" width="${n(d.width)}" height="${n(d.height)}"/>`;
    }
    from += l.copies;
  });
  let grid = "";
  for (let c = 0; c < cells; c++) {
    const p = placeLabel(c, d, s, 1);
    const filled = c + first >= 0 && c + first < total;
    grid += `<rect x="${n(p.x)}" y="${n(p.y)}" width="${n(d.width)}" height="${n(d.height)}" rx="1" fill="${filled ? "#fff" : "#eef6f1"}" stroke="#a9c9b8" stroke-width=".3" stroke-dasharray="${filled ? "none" : "1.2 1.2"}"/>`;
  }
  const symbols = [...used].map((i) => `<symbol id="s${i}" viewBox="0 0 ${n(d.width)} ${n(d.height)}">${marksSvg(layoutLabel(d, s, job.lines[i].data, Boolean(job.logoUrl)), job.logoUrl)}</symbol>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(title)}" viewBox="0 0 ${A4.width} ${A4.height}" class="label-svg"><defs>${symbols}</defs>${grid}${body}</svg>`;
}

/** Every page of a job as a document that holds the labels and nothing else. */
export function labelDocument(job: LabelJob, o: { nonce: string; auto?: boolean; page?: boolean }) {
  const { design: d, sheet: s } = job;
  const page = s.paper === "a4" ? A4 : { width: d.width, height: d.height };
  // Each different label is drawn once and repeated by reference, so 2,000 copies stay a small page.
  const symbols = job.lines.map((l, i) => `<symbol id="l${i}" viewBox="0 0 ${n(d.width)} ${n(d.height)}">${marksSvg(layoutLabel(d, s, l.data, Boolean(job.logoUrl)), job.logoUrl)}</symbol>`).join("");
  const pages: string[][] = [];
  let index = 0;
  job.lines.forEach((l, i) => {
    for (let c = 0; c < l.copies; c++, index++) {
      const at = placeLabel(index, d, s, job.start);
      (pages[at.page] ??= []).push(`<use href="#l${i}" x="${n(at.x)}" y="${n(at.y)}" width="${n(d.width)}" height="${n(d.height)}"/>`);
    }
  });
  const body = pages.map((p) => `<div class="p"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(page.width)} ${n(page.height)}">${p.join("")}</svg></div>`).join("");
  const css = `${FONTS}
@page{size:${n(page.width)}mm ${n(page.height)}mm;margin:0}
*{box-sizing:border-box;margin:0;padding:0}
body{background:#fff;color:#000}
svg{display:block;font-family:"Plus Jakarta Sans","Noto Sans Tamil",sans-serif;font-variant-numeric:tabular-nums}
.defs{position:absolute;width:0;height:0;overflow:hidden}
.p{width:${n(page.width)}mm;height:${n(page.height)}mm;overflow:hidden;break-inside:avoid}
.p+.p{break-before:page}
.p>svg{width:100%;height:100%}
.bar{position:sticky;top:0;z-index:1;display:flex;gap:12px;align-items:center;justify-content:space-between;padding:12px 16px;background:#0c3427;color:#fff;font:600 15px system-ui,sans-serif}
.bar button{height:44px;padding:0 20px;border:0;border-radius:22px;background:#2fbf7b;color:#072319;font:700 15px system-ui,sans-serif}
@media screen{body.page{background:#e7f2ec}body.page .p{margin:16px auto;background:#fff;box-shadow:0 1px 6px #0003}}
@media print{.bar{display:none}}`;
  const script = `const ready=Promise.all([document.fonts.load('400 10px "Plus Jakarta Sans"'),document.fonts.load('700 10px "Plus Jakarta Sans"'),${/[\u0B80-\u0BFF]/.test(JSON.stringify(job.lines.map((l) => l.data))) ? `document.fonts.load('400 10px "Noto Sans Tamil"','\\u0b85'),document.fonts.load('700 10px "Noto Sans Tamil"','\\u0b85'),` : ""}${job.logoUrl ? `new Promise(r=>{const i=new Image();i.onload=i.onerror=r;i.src=${JSON.stringify(job.logoUrl).replace(/</g, "\\u003c")};setTimeout(r,5000)})` : "0"}]).catch(()=>{});window.labelsReady=ready;const b=document.getElementById("go");if(b)b.onclick=()=>ready.then(()=>print());${o.auto ? "ready.then(()=>print());" : ""}`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${esc(job.title)}</title><style>${css}</style></head>
<body${o.page ? ' class="page"' : ""}>${o.page ? `<div class="bar"><span>${esc(job.title)}</span><button id="go" type="button">Print</button></div>` : ""}<svg class="defs" aria-hidden="true"><defs>${symbols}</defs></svg>${body}<script nonce="${esc(o.nonce)}">${script}</script></body></html>`;
}
