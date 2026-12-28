/**
 * The picture model and the numbers it gives (docs/visual-search.md). Pure:
 * the browser, the server and the tests share it.
 *
 * Marqo-FashionSigLIP, Apache-2.0, https://huggingface.co/Marqo/marqo-fashionSigLIP
 * The picture half only, with 8-bit weights. It runs in the browser; the file
 * is served by this app and fetched when it is built (scripts/vision-model.mjs).
 */
export const VISION = {
  /** Stored with every picture's numbers. Change it when the model or `prepare` in the worker changes: numbers of different kinds cannot be compared. */
  id: "marqo-fashionsiglip-c56244c-q8-p1",
  name: "Marqo-FashionSigLIP (8-bit)",
  licence: "Apache-2.0",
  file: "/models/marqo-fashionsiglip-c56244c-q8.onnx",
  bytes: 93_973_443,
  sha256: "f1009cfce0eedd409f601e8351eedab72e8529641105eee6517821a9a634a2f4",
  from: "https://huggingface.co/Marqo/marqo-fashionSigLIP/resolve/c56244cc94f92419e8369fa71efdaf403b124ce8/onnx/vision_model_quantized.onnx",
  /** Numbers per picture. */
  size: 768,
  /** Pixels a side that the model sees. */
  side: 224,
} as const;

/** The largest photo that is opened, and the smallest side that says anything. */
export const MAX_PHOTO_BYTES = 20 * 1024 * 1024;
export const MIN_PHOTO_SIDE = 64;

// A number of a picture of length 1 is about 0.036: times 508 uses the range of a byte well, and the few beyond 0.25 are cut.
const SCALE = 508;

/** To length 1, then to signed bytes. Null when it is no picture's numbers. */
export function pack(v: ArrayLike<number>): Int8Array | null {
  if (v.length !== VISION.size) return null;
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i] * v[i];
  const length = Math.sqrt(sum);
  if (!Number.isFinite(length) || length < 1e-6) return null;
  return Int8Array.from(v, (x) => Math.max(-127, Math.min(127, Math.round((x / length) * SCALE))));
}

export const toBase64 = (v: Int8Array) => btoa(String.fromCharCode(...new Uint8Array(v.buffer, v.byteOffset, v.byteLength)));
/** What a browser sent, or null when it cannot be a packed picture. */
export function fromBase64(text: string): Int8Array | null {
  if (text.length !== Math.ceil(VISION.size / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null;
  const raw = atob(text);
  if (raw.length !== VISION.size) return null;
  const v = Int8Array.from(raw, (c) => (c.charCodeAt(0) << 24) >> 24);
  const length = norm(v);
  // Packed numbers always have about the same length. Anything else was not made by `pack`.
  return length > SCALE * 0.6 && length < SCALE * 1.1 ? v : null;
}

export function norm(v: Int8Array) {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i] * v[i];
  return Math.sqrt(sum);
}
/** Cosine similarity: 1 for the same picture. A measure of looking alike, never a probability. */
export function cosine(a: Int8Array, b: Int8Array, na = norm(a), nb = norm(b)) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum / (na * nb || 1);
}

/**
 * Words for a similarity. The limits come from the test on 120 shoes with 240
 * other pictures of them: three in four pictures of the same shoe were above
 * 0.78, and for three in four the nearest different shoe was below 0.76.
 */
export type Likeness = "high" | "medium" | "low";
export const FLOOR = 0.6;
export const likeness = (score: number): Likeness => (score >= 0.8 ? "high" : score >= 0.7 ? "medium" : "low");
export const LIKENESS: Record<Likeness, { label: string; bars: number }> = {
  high: { label: "Looks very alike", bars: 3 },
  medium: { label: "Looks alike", bars: 2 },
  low: { label: "A little alike", bars: 1 },
};

/** What the browser noticed about a photo before it searched. */
export type PhotoNote = "dark" | "bright" | "blurred" | "plain";
export const PHOTO_NOTES: Record<PhotoNote, string> = {
  dark: "The photo is dark. More light on the shoe finds better matches.",
  bright: "The photo is very bright and shows little detail. Avoid flash or direct sun.",
  blurred: "The photo looks blurred. Hold the camera still, or choose a sharper one.",
  plain: "Hardly anything can be seen in this photo. The results mean little.",
};

export type VisualHit = {
  id: string; name: string; article: string; brand: string; category: string; image: string | null;
  likeness: Likeness; fromPaise: number; toPaise: number; mrpPaise: number; sizeSystem: string;
  colours: { name: string; hex: string }[]; sizes: { size: string; available: number }[];
  available: number; held: number; branches: { name: string; available: number }[]; sku: string;
};
export type VisualIndex = { on: boolean; total: number; ready: number; failed: number; pending: number; updatedAt: string | null };
export type PendingPicture = { productId: string; assetId: string; url: string };
