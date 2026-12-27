import type { Symbology } from "@/lib/scanning/contract";

/**
 * Reads codes from camera pictures, on the device. Uses the browser's own
 * barcode reader where it knows every format we need (Chrome on Android), and
 * ZXing compiled to WebAssembly everywhere else (Safari on iPhone, Firefox,
 * Chrome on Windows). This file is loaded only when the camera is opened, and
 * no picture ever leaves the browser.
 */
export type Reading = { value: string; format: Symbology };
export type Reader = { kind: "native" | "zxing"; read: (source: HTMLCanvasElement) => Promise<Reading[]> };

type NativeDetector = { detect: (s: CanvasImageSource) => Promise<{ rawValue: string; format: string }[]> };
type NativeClass = { new (o: { formats: string[] }): NativeDetector; getSupportedFormats?: () => Promise<string[]> };

const NATIVE: Record<string, Symbology> = { ean_13: "ean13", ean_8: "ean8", upc_a: "upca", upc_e: "upce", code_128: "code128", code_39: "code39", qr_code: "qr" };

async function nativeReader(): Promise<Reader | null> {
  const Detector = (globalThis as { BarcodeDetector?: NativeClass }).BarcodeDetector;
  if (!Detector?.getSupportedFormats) return null;
  try {
    const formats = await Detector.getSupportedFormats();
    if (!Object.keys(NATIVE).every((f) => formats.includes(f))) return null;
    const detector = new Detector({ formats: Object.keys(NATIVE) });
    // Some phones list the formats but fail on the first picture; find out now.
    const probe = document.createElement("canvas");
    probe.width = probe.height = 32;
    probe.getContext("2d")!.fillRect(0, 0, 32, 32);
    await detector.detect(probe);
    return { kind: "native", read: async (c) => (await detector.detect(c)).map((r) => ({ value: r.rawValue, format: NATIVE[r.format] ?? "other" })) };
  } catch {
    return null;
  }
}

const ZXING: Record<string, Symbology> = { EAN13: "ean13", EAN8: "ean8", UPCA: "upca", UPCE: "upce", Code128: "code128", Code39: "code39", QRCode: "qr", QRCodeModel2: "qr" };

async function zxingReader(): Promise<Reader> {
  const { prepareZXingModule, readBarcodes } = await import("zxing-wasm/reader");
  const wasm = new URL("zxing-wasm/reader/zxing_reader.wasm", import.meta.url).href;
  // Served by this app; the library's default would fetch it from a public CDN.
  await prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasm : prefix + path) }, fireImmediately: true });
  return {
    kind: "zxing",
    read: async (canvas) => {
      const image = canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height);
      const found = await readBarcodes(image, { formats: ["EAN13", "EAN8", "UPCA", "UPCE", "Code128", "Code39", "QRCode"], tryHarder: true, maxNumberOfSymbols: 4 });
      return found.filter((r) => r.isValid && r.text).map((r) => ({ value: r.text, format: ZXING[r.format] ?? "other" }));
    },
  };
}

/** Downloads what the camera needs, whichever reader this browser uses, so that it also works without internet. */
export const warmReader = () => zxingReader().then(() => undefined);

let reader: Promise<Reader> | null = null;
export function loadReader() {
  reader ??= nativeReader().then((n) => n ?? zxingReader());
  // A failed download may be tried again.
  reader.catch(() => (reader = null));
  return reader;
}
