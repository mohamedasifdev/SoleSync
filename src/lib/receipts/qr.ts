import "server-only";
import qrcode from "qrcode-generator";
import type { QrImage } from "./model";

/** A QR code as one vector path. Level M survives a creased or slightly faded receipt. */
export function qrImage(text: string): QrImage {
  const qr = qrcode(0, "M");
  qr.addData(text, "Byte");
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
  return { size, path };
}
