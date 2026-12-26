import qrcode from "qrcode-generator";

const cache = new Map<string, { size: number; path: string }>();

/** A product QR code as one path, one unit per square. Capitals and digits only, so it uses the compact alphanumeric mode. */
export function labelQr(text: string) {
  const hit = cache.get(text);
  if (hit) return hit;
  const qr = qrcode(0, "M");
  qr.addData(text, "Alphanumeric");
  qr.make();
  const size = qr.getModuleCount();
  let path = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!qr.isDark(y, x)) continue;
      let run = 1;
      while (x + run < size && qr.isDark(y, x + run)) run += 1;
      path += `M${x} ${y}h${run}v1h${-run}z`;
      x += run;
    }
  }
  if (cache.size > 600) cache.clear();
  cache.set(text, { size, path });
  return { size, path };
}
