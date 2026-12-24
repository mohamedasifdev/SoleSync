/**
 * Cloudinary delivery URLs for product images. Adds resizing, automatic
 * format (WebP/AVIF where supported) and automatic quality, so a phone on a
 * slow connection downloads a small file. Safe on the client.
 */
export function productImageUrl(url: string | null | undefined, size: number, crop: "fill" | "limit" = "fill") {
  if (!url) return null;
  const marker = "/image/upload/";
  const at = url.indexOf(marker);
  if (at === -1 || !url.startsWith("https://res.cloudinary.com/")) return url;
  const t = crop === "fill" ? `c_fill,g_auto,w_${size},h_${size},f_auto,q_auto` : `c_limit,w_${size},h_${size},f_auto,q_auto`;
  return `${url.slice(0, at + marker.length)}${t}/${url.slice(at + marker.length)}`;
}
