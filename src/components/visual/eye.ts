import { VISION, type PhotoNote } from "@/lib/visual/model";
import type { Crop, FromWorker, Reason, ToWorker } from "./worker";

/** The page's side of the picture worker: one per page, started when first needed. */

export type { Crop } from "./worker";
export type Seen = { vector: Int8Array; notes: PhotoNote[]; ms: number };
export class EyeError extends Error {
  constructor(readonly reason: Reason | "stopped") {
    super(reason);
  }
}
export const EYE_TEXT: Record<Reason | "stopped", { title: string; help: string; again: boolean }> = {
  missing: { title: "Picture search is not set up on this server", help: "The picture model is missing. Whoever runs the server can fetch it with: npm run vision:model", again: true },
  network: { title: "The download was interrupted", help: "Check your connection and try again.", again: true },
  damaged: { title: "The picture model arrived damaged", help: "Try again. If it happens again, tell whoever runs the server.", again: true },
  device: { title: "This device cannot search by picture", help: "It may be low on memory, or its browser is too old. Close other apps and try again, or use a newer browser.", again: true },
  picture: { title: "This picture could not be opened", help: "Use a JPG, PNG or WebP photo. Photos in iPhone's HEIC format open in Safari only.", again: false },
  small: { title: "The picture is too small", help: "Choose a larger photo, or a larger part of it.", again: false },
  stopped: { title: "Stopped", help: "", again: true },
};

type Waiting = { done: (s: Seen) => void; fail: (e: Error) => void };
let worker: Worker | null = null;
let count = 0;
const waiting = new Map<number, Waiting>();
let loading: { promise: Promise<void>; done: () => void; fail: (e: Error) => void } | null = null;
const watchers = new Set<(share: number) => void>();

function start() {
  if (worker) return worker;
  worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data: m }: MessageEvent<FromWorker>) => {
    if (m.type === "progress") for (const w of watchers) w(m.loaded / VISION.bytes);
    else if (m.type === "loaded") loading?.done();
    else if (m.type === "seen") {
      waiting.get(m.id)?.done(m);
      waiting.delete(m.id);
    } else if (m.id === undefined) loading?.fail(new EyeError(m.reason));
    else {
      waiting.get(m.id)?.fail(new EyeError(m.reason));
      waiting.delete(m.id);
    }
  };
  worker.onerror = () => stop("device");
  return worker;
}
const tell = (m: ToWorker) => start().postMessage(m);

/** Ends all work and frees the model's memory. */
export function stop(reason: Reason | "stopped" = "stopped") {
  worker?.terminate();
  worker = null;
  const error = new EyeError(reason);
  loading?.fail(error);
  loading = null;
  for (const w of waiting.values()) w.fail(error);
  waiting.clear();
}

/** Makes the model ready, downloading it the first time. onShare: 0 to 1 while downloading. */
export function load(onShare?: (share: number) => void): Promise<void> {
  if (onShare) watchers.add(onShare);
  if (!loading) {
    let [done, fail]: [() => void, (e: Error) => void] = [() => {}, () => {}];
    const promise = new Promise<void>((a, b) => {
      [done, fail] = [a, b];
    });
    const mine = { promise, done, fail };
    loading = mine;
    promise.catch(() => {
      if (loading === mine) loading = null;
    });
    tell({ type: "load" });
  }
  return loading.promise.finally(() => {
    if (onShare) watchers.delete(onShare);
  });
}

export function look(picture: Blob | string, crop?: Crop): Promise<Seen> {
  return new Promise((done, fail) => {
    const id = ++count;
    waiting.set(id, { done, fail });
    tell({ type: "look", id, picture, crop });
  });
}

/** Whether the model was downloaded on this device before, so that using it costs nobody's mobile data. */
export const isHere = async () => {
  try {
    return Boolean(await (await caches.open("visual-model")).match(VISION.file));
  } catch {
    return false;
  }
};
