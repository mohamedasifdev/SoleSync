"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import type { ReceiptFormat } from "@/lib/receipts/settings";

const WIDTH_MM: Record<ReceiptFormat, number> = { "58mm": 58, "80mm": 80, a4: 210 };
const PX = 96 / 25.4;

/** Shows a receipt document at its real proportions, scaled down to fit. Rolls are never enlarged beyond a comfortable reading size. */
export function PaperPreview({ src, srcDoc, format, title, className }: { src?: string; srcDoc?: string; format: ReceiptFormat; title: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [room, setRoom] = useState(0);
  const [height, setHeight] = useState(600);
  // The A4 print view leaves its margins to the printer, so the frame adds them back.
  const margin = format === "a4" ? 12 * PX : 0;
  const width = WIDTH_MM[format] * PX;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(([e]) => setRoom(e.contentRect.width));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const measure = () => {
    const doc = frame.current?.contentDocument;
    if (!doc?.body) return;
    const read = () => setHeight(Math.max(format === "a4" ? 297 * PX : 0, doc.body.scrollHeight + margin * 2));
    read();
    void doc.fonts?.ready.then(read);
  };
  const scale = room ? Math.min(format === "a4" ? 1 : 1.15, room / width) : 0;
  return (
    <div ref={box} className={cn("min-w-0 overflow-hidden", className)}>
      <div className="mx-auto overflow-hidden rounded-sm bg-white shadow-[var(--shadow-card)]" style={{ width: width * scale, height: height * scale }}>
        <div style={{ width, height, padding: margin, transform: `scale(${scale})`, transformOrigin: "0 0" }}>
          <iframe ref={frame} title={title} src={src} srcDoc={srcDoc} onLoad={measure} tabIndex={-1} scrolling="no" className="block border-0" style={{ width: width - margin * 2, height: height - margin * 2 }} />
        </div>
      </div>
    </div>
  );
}
