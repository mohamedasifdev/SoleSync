"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { displacement, dotRadius, fitFontSize, hexToRgb, stepDot } from "@/lib/halftone";

type HalftoneWordmarkProps = {
  /** The giant word printed in dots along the bottom edge. */
  wordmark: string;
  /** Footer content, laid over the dot field. */
  children: ReactNode;
  id?: string;
  className?: string;
  /** How much of the word hangs below the bottom edge, 0–0.6. */
  crop?: number;
  /** Pointer push radius in CSS px. */
  radius?: number;
};

// Theme tokens (see globals.css); fallbacks match the token values.
const TOKENS = {
  background: ["--color-forest-950", "#072319"],
  dot: ["--color-mint-600", "#1f9d62"],
  pushed: ["--color-mint-200", "#cdeadb"],
} as const;

/**
 * Site footer whose wordmark is set enormous, cropped by the bottom edge and
 * printed as halftone dots. Dots part around the pointer on springs and
 * brighten as they move; a click sends a ring through the word. Motion is
 * disabled for visitors who prefer reduced motion.
 */
export function HalftoneWordmark({
  wordmark,
  children,
  id,
  className,
  crop = 0.18,
  radius = 80,
}: HalftoneWordmarkProps) {
  const rootRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!root || !canvas || !ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const styles = getComputedStyle(root);
    const token = ([name, fallback]: readonly [string, string]) =>
      styles.getPropertyValue(name).trim() || fallback;
    const bg = token(TOKENS.background);
    const dotHex = token(TOKENS.dot);
    const dotRgb = hexToRgb(dotHex) ?? [31, 157, 98];
    const pushedRgb = hexToRgb(token(TOKENS.pushed)) ?? [205, 234, 219];

    let w = 0;
    let h = 0;
    let dpr = 1;
    let px = -1e5;
    let py = -1e5;
    let raf = 0;
    let visible = true;
    let awake = true;
    let ring = { x: 0, y: 0, t: -1 };
    // Flat array per dot: x, y, vx, vy, homeX, homeY, r
    let dots = new Float32Array(0);
    let count = 0;
    let grain: CanvasPattern | null = null;

    const layout = () => {
      const rect = root.getBoundingClientRect();
      w = Math.max(1, Math.round(rect.width));
      h = Math.max(1, Math.round(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);

      // Set the word on a 1x mask, sized to fill the width.
      const mask = document.createElement("canvas");
      mask.width = w;
      mask.height = h;
      const m = mask.getContext("2d", { willReadFrequently: true });
      if (!m) return;
      const family = styles.fontFamily;
      m.font = `800 100px ${family}`;
      const size = fitFontSize(m.measureText(wordmark).width, w * 1.02);
      m.font = `800 ${size}px ${family}`;
      const box = m.measureText(wordmark);
      const cap = box.actualBoundingBoxAscent || size * 0.72;
      m.fillStyle = "#000";
      m.textBaseline = "alphabetic";
      m.fillText(wordmark, (w - box.width) / 2, h + cap * Math.min(0.6, Math.max(0, crop)));
      const img = m.getImageData(0, 0, w, h).data;

      const gap = w < 640 ? 4 : 6;
      const cols = Math.ceil(w / gap);
      const rows = Math.ceil(h / gap);
      const tmp: number[] = [];
      for (let gy = 0; gy < rows; gy++) {
        for (let gx = 0; gx < cols; gx++) {
          let sum = 0;
          for (let sy = 0; sy < 3; sy++) {
            for (let sx = 0; sx < 3; sx++) {
              const x = Math.min(w - 1, Math.floor(gx * gap + ((sx + 0.5) * gap) / 3));
              const y = Math.min(h - 1, Math.floor(gy * gap + ((sy + 0.5) * gap) / 3));
              sum += img[(y * w + x) * 4 + 3];
            }
          }
          const coverage = sum / (9 * 255);
          if (coverage < 0.06) continue;
          const hx = gx * gap + gap / 2;
          const hy = gy * gap + gap / 2;
          tmp.push(hx, hy, 0, 0, hx, hy, dotRadius(coverage, gap));
        }
      }
      dots = new Float32Array(tmp);
      count = tmp.length / 7;

      // Fixed tile of print grain, laid over every frame.
      const tile = document.createElement("canvas");
      tile.width = tile.height = 256;
      const g = tile.getContext("2d");
      if (g) {
        const data = g.createImageData(256, 256);
        for (let i = 0; i < data.data.length; i += 4) {
          const v = Math.random() * 255;
          data.data[i] = data.data[i + 1] = data.data[i + 2] = v;
          data.data[i + 3] = Math.random() < 0.5 ? 0 : 255;
        }
        g.putImageData(data, 0, 0);
        grain = ctx.createPattern(tile, "repeat");
      }
      awake = true;
    };

    const draw = (now: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      const r = reduced ? 0 : radius;
      const ringAge = ring.t < 0 ? 1e9 : now - ring.t;
      const ringR = ringAge * 0.9;
      let moving = false;

      for (let i = 0; i < count; i++) {
        const j = i * 7;
        let x = dots[j];
        let y = dots[j + 1];
        let vx = dots[j + 2];
        let vy = dots[j + 3];
        const hx = dots[j + 4];
        const hy = dots[j + 5];
        if (!reduced) {
          if (ringAge < 900) {
            const dx = hx - ring.x;
            const dy = hy - ring.y;
            const d = Math.sqrt(dx * dx + dy * dy) + 0.001;
            const band = 1 - Math.min(1, Math.abs(d - ringR) / 26);
            if (band > 0) {
              const f = band * 3.2 * (1 - ringAge / 900);
              vx += (dx / d) * f;
              vy += (dy / d) * f;
            }
          }
          [x, y, vx, vy] = stepDot(x, y, vx, vy, hx, hy, px, py, r);
          if (Math.abs(vx) + Math.abs(vy) > 0.02 || Math.abs(x - hx) + Math.abs(y - hy) > 0.05) {
            moving = true;
          } else {
            x = hx;
            y = hy;
            vx = 0;
            vy = 0;
          }
          dots[j] = x;
          dots[j + 1] = y;
          dots[j + 2] = vx;
          dots[j + 3] = vy;
        }
        const k = displacement(x, y, hx, hy, 28);
        ctx.fillStyle =
          k > 0.02
            ? `rgb(${Math.round(dotRgb[0] + (pushedRgb[0] - dotRgb[0]) * k)},${Math.round(
                dotRgb[1] + (pushedRgb[1] - dotRgb[1]) * k,
              )},${Math.round(dotRgb[2] + (pushedRgb[2] - dotRgb[2]) * k)})`
            : dotHex;
        ctx.beginPath();
        ctx.arc(x, y, dots[j + 6], 0, Math.PI * 2);
        ctx.fill();
      }

      if (grain) {
        ctx.globalAlpha = 0.045;
        ctx.globalCompositeOperation = "overlay";
        ctx.fillStyle = grain;
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = "source-over";
      }
      // Sleep once every dot is home and nothing is pushing.
      awake = moving || ringAge < 900 || px > -1e4;
    };

    const loop = (now: number) => {
      raf = 0;
      if (!visible) return;
      draw(now);
      if (awake) raf = requestAnimationFrame(loop);
    };
    const wake = () => {
      awake = true;
      if (!raf && visible) raf = requestAnimationFrame(loop);
    };

    const toLocal = (e: PointerEvent) => {
      const b = canvas.getBoundingClientRect();
      return [e.clientX - b.left, e.clientY - b.top] as const;
    };
    const onMove = (e: PointerEvent) => {
      [px, py] = toLocal(e);
      wake();
    };
    const onLeave = () => {
      px = py = -1e5;
      wake();
    };
    const onDown = (e: PointerEvent) => {
      if (reduced || (e.target as HTMLElement).closest("a,button")) return;
      const [x, y] = toLocal(e);
      ring = { x, y, t: performance.now() };
      wake();
    };

    layout();
    draw(performance.now());

    if (!reduced) {
      root.addEventListener("pointermove", onMove);
      root.addEventListener("pointerleave", onLeave);
      root.addEventListener("pointerdown", onDown);
    }
    const ro = new ResizeObserver(() => {
      layout();
      wake();
    });
    ro.observe(root);
    const io = new IntersectionObserver(([entry]) => {
      visible = entry ? entry.isIntersecting : true;
      if (visible) wake();
    });
    io.observe(root);
    // Re-set the word once the web font has loaded.
    let alive = true;
    document.fonts?.ready.then(() => {
      if (!alive) return;
      layout();
      wake();
    });

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      root.removeEventListener("pointermove", onMove);
      root.removeEventListener("pointerleave", onLeave);
      root.removeEventListener("pointerdown", onDown);
    };
  }, [wordmark, crop, radius]);

  return (
    <footer ref={rootRef} id={id} className={cn("relative isolate overflow-hidden bg-forest-950", className)}>
      <canvas ref={canvasRef} aria-hidden="true" className="absolute inset-0 -z-10 block size-full" />
      {children}
      {/* Space the cropped wordmark prints into */}
      <div aria-hidden="true" className="h-[clamp(88px,16vw,280px)]" />
    </footer>
  );
}

export function BackToTop({ className }: { className?: string }) {
  return (
    <button
      type="button"
      onClick={() => {
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
      }}
      className={className}
    >
      Back to top ↑
    </button>
  );
}
