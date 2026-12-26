"use client";

import { CameraOff, Flashlight, FlashlightOff, RefreshCw, SwitchCamera } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import type { Reading } from "./detector";

type Problem = { title: string; help: string };
const problemOf = (e: unknown): Problem => {
  const name = (e as { name?: string })?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return { title: "The camera is not allowed", help: "Allow the camera for SoleSync in your browser's site settings, then try again. You can also type the code." };
  if (name === "NotFoundError" || name === "OverconstrainedError") return { title: "No camera was found", help: "Connect a camera, or type the code instead." };
  if (name === "NotReadableError" || name === "AbortError") return { title: "The camera is busy", help: "Another app may be using it. Close that app, then try again." };
  return { title: "The camera could not start", help: "Check your connection and try again, or type the code instead." };
};

/** Codes gone from view this long may be read again, so one held still counts once and showing it again counts again. */
const GONE_MS = 900;
/** Time between looks: quick enough to feel instant, slow enough to keep a phone cool. */
const PAUSE_MS = 90;

type Caps = MediaTrackCapabilities & { torch?: boolean };

/**
 * The camera, reading codes until it is closed. Nothing asks for the camera
 * before this is shown, and every track is stopped when it goes away, when the
 * page is hidden, and when it is closed while still starting.
 */
export function Camera({ onRead, paused, className }: { onRead: (r: Reading) => void; paused?: boolean; className?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const track = useRef<MediaStreamTrack | null>(null);
  const [state, setState] = useState<"starting" | "on" | "stopped">("starting");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [torch, setTorch] = useState<boolean | null>(null);
  const [slow, setSlow] = useState(false);
  const read = useEffectEvent(onRead);
  const isPaused = useEffectEvent(() => Boolean(paused));

  useEffect(() => {
    let live = true;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const seen = new Map<string, number>();
    const el = video.current;

    const stop = () => {
      live = false;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
      track.current = null;
      if (el) el.srcObject = null;
    };

    const start = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("no camera"), { name: "NotFoundError" });
        const [media, { loadReader }] = await Promise.all([
          navigator.mediaDevices.getUserMedia({ audio: false, video: { ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: "environment" } }), width: { ideal: 1280 }, height: { ideal: 720 } } }),
          import("./detector"),
        ]);
        stream = media;
        // Closed while the permission question was open: let the camera go again.
        if (!live || !el) return stop();
        const t = media.getVideoTracks()[0];
        track.current = t;
        t.addEventListener("ended", () => live && (stop(), setState("stopped")));
        el.srcObject = media;
        await el.play().catch(() => {});
        const caps = (t.getCapabilities?.() ?? {}) as Caps;
        setTorch(caps.torch ? false : null);
        const list = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === "videoinput" && d.deviceId);
        const reader = await loadReader();
        if (!live) return stop();
        setCameras(list);
        setState("on");

        const canvas = document.createElement("canvas");
        const since = performance.now();
        let last = "";
        const look = async () => {
          if (!live) return;
          if (el.videoWidth && !isPaused()) {
            // Only the middle of the picture, where the frame is drawn: less work and no codes from the next box.
            const w = el.videoWidth * 0.86;
            const h = Math.min(el.videoHeight * 0.72, w);
            const k = Math.min(1, 960 / w);
            canvas.width = Math.round(w * k);
            canvas.height = Math.round(h * k);
            canvas.getContext("2d", { willReadFrequently: true })!.drawImage(el, (el.videoWidth - w) / 2, (el.videoHeight - h) / 2, w, h, 0, 0, canvas.width, canvas.height);
            const found = await reader.read(canvas).catch(() => []);
            if (!live) return;
            const now = performance.now();
            for (const [code, at] of seen) if (now - at > GONE_MS) seen.delete(code);
            const first = found[0];
            if (first) {
              const known = seen.has(first.value);
              // Code 39 and others without a check digit must be read the same way twice.
              const sure = first.format !== "code39" || last === first.value;
              for (const f of found) if (seen.has(f.value) || (f === first && sure)) seen.set(f.value, now);
              if (!known && sure) read(first);
            }
            last = first?.value ?? "";
            if (now - since > 12_000 && !seen.size) setSlow(true);
            if (seen.size) setSlow(false);
          }
          timer = setTimeout(look, PAUSE_MS);
        };
        void look();
      } catch (e) {
        if (!live) return stop();
        stop();
        setProblem(problemOf(e));
      }
    };
    void start();

    // A phone put in a pocket, or another tab: the camera light must go off.
    const onHidden = () => {
      if (document.visibilityState !== "hidden" || !live) return;
      stop();
      setState("stopped");
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", stop);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, [attempt, deviceId]);

  const again = () => {
    setProblem(null);
    setSlow(false);
    setState("starting");
    setAttempt((a) => a + 1);
  };
  const toggleTorch = async () => {
    const next = !torch;
    try {
      await track.current?.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorch(next);
    } catch {
      setTorch(null);
    }
  };
  const nextCamera = () => {
    const now = track.current?.getSettings().deviceId ?? deviceId;
    const i = cameras.findIndex((c) => c.deviceId === now);
    setState("starting");
    setDeviceId(cameras[(i + 1) % cameras.length].deviceId);
  };
  const round = "inline-flex size-11 items-center justify-center rounded-full bg-forest-950/70 text-white backdrop-blur hover:bg-forest-950 focus-visible:outline-2 focus-visible:outline-mint-400";

  return (
    <div className={cn("relative isolate overflow-hidden rounded-2xl bg-forest-950", className)}>
      <video ref={video} muted playsInline aria-label="Camera picture" className={cn("absolute inset-0 size-full object-cover", state !== "on" && "invisible")} />
      {problem ? (
        <div role="alert" className="relative flex size-full flex-col items-center justify-center gap-2 p-5 text-center text-white">
          <CameraOff className="size-7 text-mint-300" aria-hidden="true" />
          <p className="font-semibold">{problem.title}</p>
          <p className="max-w-72 text-sm text-mint-200">{problem.help}</p>
          <button type="button" onClick={again} className={cn(secondarySmall, "mt-1")}>
            <RefreshCw className="size-4" aria-hidden="true" />
            Try again
          </button>
        </div>
      ) : state === "starting" ? (
        <div role="status" className="relative flex size-full flex-col items-center justify-center gap-3 text-sm text-mint-200">
          <LatticeLoader className="size-9 text-mint-400" />
          Starting the camera…
        </div>
      ) : state === "stopped" ? (
        <div className="relative flex size-full flex-col items-center justify-center gap-3 text-sm text-mint-200">
          The camera was paused.
          <button type="button" onClick={again} className={secondarySmall}>
            Continue scanning
          </button>
        </div>
      ) : (
        <>
          {/* The frame marks the part of the picture that is read. */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-[7%] inset-y-[14%] rounded-xl shadow-[0_0_0_100vmax_rgb(7_35_25/0.45)] ring-2 ring-mint-400">
            <span className="absolute inset-x-4 top-1/2 h-px bg-mint-300/80" />
          </div>
          <div className="absolute right-3 bottom-3 flex gap-2">
            {torch !== null && (
              <button type="button" onClick={toggleTorch} aria-pressed={torch} aria-label="Camera light" className={round}>
                {torch ? <FlashlightOff className="size-5" aria-hidden="true" /> : <Flashlight className="size-5" aria-hidden="true" />}
              </button>
            )}
            {cameras.length > 1 && (
              <button type="button" onClick={nextCamera} aria-label="Use the next camera" className={round}>
                <SwitchCamera className="size-5" aria-hidden="true" />
              </button>
            )}
          </div>
          {slow && (
            <p role="status" className="absolute inset-x-3 top-3 rounded-lg bg-forest-950/80 px-3 py-1.5 text-center text-xs text-white">
              Nothing read yet. Add light, hold the code flat, and move a little closer or farther away.
            </p>
          )}
        </>
      )}
    </div>
  );
}
