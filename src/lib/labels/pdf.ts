import "server-only";
import PDFDocument from "pdfkit";
import { Pen, finish, loadFonts } from "@/lib/receipts/pdf";
import { A4 } from "./design";
import type { LabelJob } from "./html";
import { layoutLabel, placeLabel } from "./layout";

const MM = 72 / 25.4;

/** A label job as a PDF: the same layout as the preview, with bars and QR codes as shapes, never as pictures. Black only. */
export async function labelsPdf(job: LabelJob, logo: Buffer | null): Promise<Buffer> {
  const { design: d, sheet: s } = job;
  const f = await loadFonts();
  const page = s.paper === "a4" ? A4 : { width: d.width, height: d.height };
  const size: [number, number] = [page.width * MM, page.height * MM];
  const pdf = new PDFDocument({ size, margin: 0, autoFirstPage: false, font: f.L as unknown as string, info: { Title: job.title, Creator: "SoleSync", Producer: "SoleSync" } });
  for (const [name, data] of Object.entries(f)) pdf.registerFont(name, data);
  const pen = new Pen(pdf);
  let current = -1;
  let index = 0;
  for (const line of job.lines) {
    const label = layoutLabel(d, s, line.data, Boolean(logo));
    for (let c = 0; c < line.copies; c++, index++) {
      const at = placeLabel(index, d, s, job.start);
      while (current < at.page) {
        pdf.addPage({ size, margin: 0 });
        current += 1;
      }
      for (const m of label.marks) {
        const x = (at.x + m.x) * MM;
        const y = (at.y + m.y) * MM;
        if (m.t === "path") pdf.save().translate(x, y).scale(m.sx * MM, m.sy * MM).path(m.d).fill("#000000").restore();
        else if (m.t === "logo") {
          try {
            if (logo) pdf.image(logo, x, y, { fit: [m.w * MM, m.h * MM], valign: "center" });
          } catch (error) {
            console.error("[labels] logo skipped", (error as Error).message);
          }
        } else {
          const style = { size: m.size * MM, bold: m.bold };
          const width = m.anchor === "start" ? 0 : pen.width(m.text, style);
          pen.line(m.text, x - (m.anchor === "middle" ? width / 2 : width), y, style);
        }
      }
    }
  }
  return finish(pdf);
}
