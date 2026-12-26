"use client";

import { Check, Copy, Download } from "lucide-react";
import { useState } from "react";
import { secondarySmall } from "@/components/workspace/styles";
import { barsPath, code128, QUIET } from "@/lib/barcodes/code128";
import { productQr } from "@/lib/barcodes/codes";
import { labelQr } from "@/lib/labels/qr";
import { cn } from "@/lib/cn";

/** Code 128 with its quiet zones, black on white whatever is behind it. */
export function BarcodeSvg({ code, className }: { code: string; className?: string }) {
  const bars = code128(code);
  return (
    <svg role="img" aria-label={`Barcode ${code}`} viewBox={`0 0 ${bars.width + QUIET * 2} 40`} preserveAspectRatio="none" className={cn("bg-white", className)}>
      <path transform={`translate(${QUIET} 0)`} d={barsPath(bars, 40)} shapeRendering="crispEdges" />
    </svg>
  );
}

export function ProductQrSvg({ variantId, title, className }: { variantId: string; title: string; className?: string }) {
  const qr = labelQr(productQr(variantId));
  return (
    <svg role="img" aria-label={`QR code of ${title}`} viewBox={`-4 -4 ${qr.size + 8} ${qr.size + 8}`} className={cn("bg-white", className)}>
      <path d={qr.path} shapeRendering="crispEdges" />
    </svg>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={secondarySmall}
      onClick={() =>
        navigator.clipboard?.writeText(value).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          },
          () => {},
        )
      }
    >
      {copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
      <span role="status">{copied ? "Copied" : label}</span>
    </button>
  );
}

/** Draws a code into a PNG in whole pixels, so it stays sharp when printed, and saves it. */
function savePicture(name: string, width: number, height: number, scale: number, draw: (c: CanvasRenderingContext2D) => void, caption: string[]) {
  const line = 34;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(width * scale, 360);
  canvas.height = height * scale + (caption.length ? caption.length * line + 24 : 0);
  const c = canvas.getContext("2d")!;
  c.fillStyle = "#fff";
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.fillStyle = "#000";
  c.save();
  c.translate(Math.floor((canvas.width - width * scale) / 2), 0);
  c.scale(scale, scale);
  draw(c);
  c.restore();
  c.textAlign = "center";
  caption.forEach((t, i) => {
    c.font = `${i === 0 ? 700 : 500} 26px "Plus Jakarta Sans", system-ui, sans-serif`;
    c.fillText(t, canvas.width / 2, height * scale + (i + 1) * line - 8, canvas.width - 24);
  });
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${name.replace(/[^\w.-]+/g, "-")}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }, "image/png");
}

type Named = { sku: string; title: string; detail: string };
export function DownloadQr({ variantId, item }: { variantId: string; item: Named }) {
  return (
    <button
      type="button"
      className={secondarySmall}
      onClick={() => {
        const qr = labelQr(productQr(variantId));
        savePicture(`qr-${item.sku}`, qr.size + 8, qr.size + 8, 16, (c) => (c.translate(4, 4), c.fill(new Path2D(qr.path))), [item.title, item.detail]);
      }}
    >
      <Download className="size-4" aria-hidden="true" />
      QR image
    </button>
  );
}
export function DownloadBarcode({ code, item }: { code: string; item: Named }) {
  return (
    <button
      type="button"
      className={secondarySmall}
      onClick={() => {
        const bars = code128(code);
        savePicture(`barcode-${item.sku}`, bars.width + QUIET * 2, 60, 5, (c) => (c.translate(QUIET, 4), c.fill(new Path2D(barsPath(bars, 56)))), [code, `${item.title}, ${item.detail}`]);
      }}
    >
      <Download className="size-4" aria-hidden="true" />
      Barcode image
    </button>
  );
}
