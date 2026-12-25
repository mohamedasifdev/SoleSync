import "server-only";

/** Headers for anything that shows a customer's bill: kept by no cache, listed by no search engine, and its address passed to no other site. */
export const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
} as const;

export function pdfResponse(pdf: Buffer, fileName: string, inline = false) {
  return new Response(new Uint8Array(pdf), {
    headers: { ...PRIVATE_HEADERS, "Content-Type": "application/pdf", "Content-Length": String(pdf.length), "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${fileName}"` },
  });
}
