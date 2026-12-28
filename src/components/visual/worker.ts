import * as ort from "onnxruntime-web/wasm";
import { MIN_PHOTO_SIDE, pack, VISION, type PhotoNote } from "@/lib/visual/model";

/**
 * Turns pictures into numbers, on this device and away from the page, so that
 * the page stays quick. The photo is not sent anywhere: only the numbers go
 * back to the page.
 */

export type Crop = { x: number; y: number; w: number; h: number };
export type ToWorker = { type: "load" } | { type: "look"; id: number; picture: Blob | string; crop?: Crop };
export type FromWorker =
  | { type: "progress"; loaded: number }
  | { type: "loaded" }
  | { type: "failed"; id?: number; reason: Reason }
  | { type: "seen"; id: number; vector: Int8Array; notes: PhotoNote[]; ms: number };
/** missing: the server has no model. network: could not be downloaded. damaged: another file than expected. device: this browser cannot run it. picture: cannot be opened. small: too small. */
export type Reason = "missing" | "network" | "damaged" | "device" | "picture" | "small";

class Problem extends Error {
  constructor(readonly reason: Reason) {
    super(reason);
  }
}
// Not named "solesync-…": the service worker clears those with every new version of the app, and this file is large.
const STORE = "visual-model";
const say = (m: FromWorker, move: Transferable[] = []) => (self as unknown as { postMessage: (m: unknown, t: Transferable[]) => void }).postMessage(m, move);

async function modelFile(): Promise<Uint8Array<ArrayBuffer>> {
  const store = await caches.open(STORE).catch(() => null);
  const kept = await store?.match(VISION.file).catch(() => undefined);
  if (kept) {
    const bytes = new Uint8Array(await kept.arrayBuffer());
    if (bytes.length === VISION.bytes) return bytes;
    await store!.delete(VISION.file);
  }
  const res = await fetch(VISION.file, { credentials: "omit" }).catch(() => null);
  if (!res) throw new Problem("network");
  if (!res.ok || !res.body) throw new Problem("missing");
  const bytes = new Uint8Array(VISION.bytes);
  let at = 0;
  let told = 0;
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (at + value.length > bytes.length) throw new Problem("damaged");
      bytes.set(value, at);
      at += value.length;
      if (at - told > 500_000) say({ type: "progress", loaded: (told = at) });
    }
  } catch (e) {
    throw e instanceof Problem ? e : new Problem("network");
  }
  if (at !== bytes.length) throw new Problem("damaged");
  if (crypto.subtle) {
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (hash !== VISION.sha256) throw new Problem("damaged");
  }
  if (store) {
    for (const old of await store.keys()) await store.delete(old);
    // Without room for it the model still works, and is downloaded again next time.
    await store.put(VISION.file, new Response(bytes)).catch(() => undefined);
  }
  return bytes;
}

let session: Promise<ort.InferenceSession> | null = null;
function open() {
  session ??= (async () => {
    // More threads need a page kept apart from other sites, which sign-in and pictures here do not allow.
    ort.env.wasm.numThreads = 1;
    ort.env.logLevel = "error";
    ort.env.wasm.wasmPaths = { wasm: new URL("onnxruntime-web/ort-wasm-simd-threaded.wasm", import.meta.url).href };
    const file = await modelFile();
    return ort.InferenceSession.create(file, { executionProviders: ["wasm"] }).catch((e) => {
      console.error("[picture search]", e);
      throw new Problem("device");
    });
  })();
  session.catch(() => (session = null));
  return session;
}

async function bitmapOf(picture: Blob | string) {
  let blob = picture;
  if (typeof blob === "string") {
    const res = await fetch(blob, { credentials: "omit", referrerPolicy: "no-referrer" }).catch(() => null);
    if (!res) throw new Problem("network");
    if (!res.ok) throw new Problem("picture");
    blob = await res.blob();
  }
  return createImageBitmap(blob).catch(() => {
    throw new Problem("picture");
  });
}

/** The way the model was tested: the whole picture fitted into a white square, then numbers from -1 to 1. */
function prepare(image: ImageBitmap, crop?: Crop) {
  const part = crop ? { x: crop.x * image.width, y: crop.y * image.height, w: crop.w * image.width, h: crop.h * image.height } : { x: 0, y: 0, w: image.width, h: image.height };
  if (Math.min(part.w, part.h) < MIN_PHOTO_SIDE) throw new Problem("small");
  const n = VISION.side;
  const k = n / Math.max(part.w, part.h);
  const [w, h] = [Math.max(1, Math.round(part.w * k)), Math.max(1, Math.round(part.h * k))];
  const [x, y] = [Math.floor((n - w) / 2), Math.floor((n - h) / 2)];
  const canvas = new OffscreenCanvas(n, n).getContext("2d", { willReadFrequently: true })!;
  canvas.fillStyle = "#fff";
  canvas.fillRect(0, 0, n, n);
  canvas.imageSmoothingEnabled = true;
  canvas.imageSmoothingQuality = "high";
  canvas.drawImage(image, part.x, part.y, part.w, part.h, x, y, w, h);
  const { data } = canvas.getImageData(0, 0, n, n);
  const pixels = new Float32Array(3 * n * n);
  for (let i = 0; i < n * n; i++) for (let c = 0; c < 3; c++) pixels[c * n * n + i] = data[i * 4 + c] / 127.5 - 1;
  return { pixels, notes: notesOf(data, n, { x, y, w, h }) };
}

/** Light and sharpness of what the model sees. Advice only: a search is never refused for it. */
function notesOf(data: Uint8ClampedArray, n: number, r: { x: number; y: number; w: number; h: number }): PhotoNote[] {
  const grey = (x: number, y: number) => {
    const i = (y * n + x) * 4;
    return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  };
  let [sum, squares, edges, count] = [0, 0, 0, 0];
  for (let y = r.y + 1; y < r.y + r.h - 1; y++)
    for (let x = r.x + 1; x < r.x + r.w - 1; x++) {
      const g = grey(x, y);
      const edge = 4 * g - grey(x - 1, y) - grey(x + 1, y) - grey(x, y - 1) - grey(x, y + 1);
      sum += g;
      squares += g * g;
      edges += edge * edge;
      count++;
    }
  if (!count) return [];
  const mean = sum / count;
  const spread = Math.sqrt(Math.max(0, squares / count - mean * mean));
  if (spread < 6) return ["plain"];
  const notes: PhotoNote[] = [];
  if (mean < 45) notes.push("dark");
  if (mean > 235 && spread < 25) notes.push("bright");
  // Sharpness against contrast, so that a pale shoe on white is not called blurred.
  if (edges / count / (spread * spread) < 0.012) notes.push("blurred");
  return notes;
}

const queue: ToWorker[] = [];
let busy = false;
async function next() {
  if (busy) return;
  busy = true;
  for (let m = queue.shift(); m; m = queue.shift()) {
    const id = m.type === "look" ? m.id : undefined;
    try {
      const model = await open();
      if (m.type === "load") {
        say({ type: "loaded" });
        continue;
      }
      const image = await bitmapOf(m.picture);
      let ready;
      try {
        ready = prepare(image, m.crop);
      } finally {
        image.close();
      }
      const from = performance.now();
      const out = await model.run({ pixel_values: new ort.Tensor("float32", ready.pixels, [1, 3, VISION.side, VISION.side]) }).catch(() => {
        throw new Problem("device");
      });
      const vector = pack(out.image_embeds.data as Float32Array);
      if (!vector) throw new Problem("device");
      say({ type: "seen", id: m.id, vector, notes: ready.notes, ms: Math.round(performance.now() - from) }, [vector.buffer]);
    } catch (e) {
      if (!(e instanceof Problem)) console.error("[picture search]", e);
      say({ type: "failed", id, reason: e instanceof Problem ? e.reason : "device" });
    }
  }
  busy = false;
}
self.addEventListener("message", (e: MessageEvent<ToWorker>) => {
  queue.push(e.data);
  void next();
});
