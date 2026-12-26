"use client";

import { Camera as CameraIcon, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { signal } from "@/components/scanner/settings";
import { useKeyboardScanner } from "@/components/scanner/useKeyboardScanner";
import { secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";

const Camera = dynamic(() => import("@/components/scanner/Camera").then((m) => m.Camera), { ssr: false, loading: () => <div className="size-full animate-pulse rounded-2xl bg-forest-950" /> });

/** Reads a code as it is, without looking it up: for entering barcodes. Listens for connected scanners while shown. */
export function CodeCapture({ onCode, enabled = true, label = "Scan with camera", className }: { onCode: (code: string, format: string | null) => void; enabled?: boolean; label?: string; className?: string }) {
  const [camera, setCamera] = useState(false);
  const take = (code: string, format: string | null) => {
    onCode(code, format);
    signal(true);
  };
  useKeyboardScanner((code) => take(code, null), enabled);
  return (
    <div className={className}>
      <button type="button" aria-pressed={camera} onClick={() => setCamera((c) => !c)} className={cn(secondarySmall, "h-10")}>
        {camera ? <X className="size-4" aria-hidden="true" /> : <CameraIcon className="size-4" aria-hidden="true" />}
        {camera ? "Close camera" : label}
      </button>
      {camera && <Camera paused={!enabled} onRead={(r) => take(r.value, r.format)} className="mt-3 h-56 w-full" />}
    </div>
  );
}
