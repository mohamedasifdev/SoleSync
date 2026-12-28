"use client";

import { Camera, CameraOff, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Dialog } from "@/components/inventory/kit";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { primarySmall, secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";

const PROBLEMS: Record<string, string> = {
  NotAllowedError: "Allow the camera for SoleSync in your browser's site settings, then try again.",
  SecurityError: "Allow the camera for SoleSync in your browser's site settings, then try again.",
  NotFoundError: "No camera was found on this device.",
  NotReadableError: "Another app may be using the camera. Close it, then try again.",
};

/** One photo of a shoe. The camera runs only while this is open, and the photo goes only to the page. */
export function PhotoCamera({ open, onClose, onPhoto }: { open: boolean; onClose: () => void; onPhoto: (photo: Blob) => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Take a photo" description="One shoe from the side, in good light, on a plain background.">
      <View onPhoto={onPhoto} />
    </Dialog>
  );
}

function View({ onPhoto }: { onPhoto: (photo: Blob) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<"starting" | "on" | "failed">("starting");
  const [help, setHelp] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    let stream: MediaStream | null = null;
    const end = () => {
      live = false;
      stream?.getTracks().forEach((t) => t.stop());
    };
    const el = video.current;
    const hidden = () => {
      if (document.visibilityState !== "hidden" || !live) return;
      end();
      setHelp("The camera was paused while you were away.");
      setState("failed");
    };
    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { name: "NotFoundError" });
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 960 } } });
        // Closed while the permission question was open: let the camera go again.
        if (!live || !el) return end();
        el.srcObject = stream;
        await el.play().catch(() => {});
        if (live) setState("on");
      } catch (e) {
        if (!live) return;
        setHelp(PROBLEMS[(e as Error).name] ?? "The camera could not start. Try again, or choose a photo instead.");
        setState("failed");
      }
    })();
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      end();
    };
  }, [attempt]);

  const shoot = () => {
    const el = video.current;
    if (!el?.videoWidth) return;
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [el.videoWidth, el.videoHeight];
    canvas.getContext("2d")!.drawImage(el, 0, 0);
    canvas.toBlob((b) => b && onPhoto(b), "image/jpeg", 0.92);
  };

  return (
    <div className="grid justify-items-center gap-4">
      <div className="relative aspect-4/3 w-full overflow-hidden rounded-2xl bg-forest-950">
        <video ref={video} muted playsInline aria-label="Camera picture" className={cn("size-full object-contain", state !== "on" && "invisible")} />
        {state !== "on" && (
          <div role={state === "failed" ? "alert" : "status"} className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 text-center text-sm text-mint-200">
            {state === "starting" ? <LatticeLoader className="size-9 text-mint-400" /> : <CameraOff className="size-7 text-mint-300" aria-hidden="true" />}
            <p className="max-w-80">{state === "starting" ? "Starting the camera…" : help}</p>
            {state === "failed" && (
              <button
                type="button"
                className={secondarySmall}
                onClick={() => {
                  setState("starting");
                  setAttempt((a) => a + 1);
                }}
              >
                <RefreshCw className="size-4" aria-hidden="true" />
                Try again
              </button>
            )}
          </div>
        )}
      </div>
      <button type="button" data-autofocus disabled={state !== "on"} onClick={shoot} className={cn(primarySmall, "h-12 px-6 text-base")}>
        <Camera className="size-5" aria-hidden="true" />
        Take photo
      </button>
    </div>
  );
}
