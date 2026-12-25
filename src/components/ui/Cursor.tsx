"use client";

import gsap from "gsap";
import { useEffect, useState } from "react";
import TargetCursor from "./TargetCursor";

const INTERACTIVE = "a, button, [role='tab'], [role='radio'], [data-cursor]";
const QUERY = "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)";

/**
 * The site's cursor: a dot inside slowly turning brackets, which lock onto
 * links and buttons. Mint 600 stays readable on the light canvas and on the
 * dark forest sections. It also drives two hover effects: [data-magnetic]
 * elements lean toward the pointer, and [data-spotlight] cards get --mx/--my
 * for a glow that follows it.
 * Only on mouse-type pointers without reduced motion; touch keeps the
 * native behaviour.
 */
export function Cursor() {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia(QUERY);
    const sync = () => setEnabled(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    // Magnetic and spotlight effects work for every fine pointer;
    // the custom cursor itself only when enabled.
    let magnet: HTMLElement | null = null;
    const release = (el: HTMLElement) => gsap.to(el, { x: 0, y: 0, duration: 0.7, ease: "elastic.out(1, 0.4)" });

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const target = e.target instanceof Element ? e.target : null;

      const spot = target?.closest<HTMLElement>("[data-spotlight]");
      if (spot) {
        const r = spot.getBoundingClientRect();
        spot.style.setProperty("--mx", `${e.clientX - r.left}px`);
        spot.style.setProperty("--my", `${e.clientY - r.top}px`);
      }

      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const next = target?.closest<HTMLElement>("[data-magnetic]") ?? null;
      if (magnet && magnet !== next) release(magnet);
      magnet = next;
      if (magnet) {
        const r = magnet.getBoundingClientRect();
        gsap.to(magnet, {
          x: (e.clientX - (r.left + r.width / 2)) * 0.25,
          y: (e.clientY - (r.top + r.height / 2)) * 0.3,
          duration: 0.4,
          ease: "power3.out",
        });
      }
    };
    const onLeave = () => {
      if (magnet) release(magnet);
      magnet = null;
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  if (!enabled) return null;
  return (
    <TargetCursor
      targetSelector={INTERACTIVE}
      cursorColor="var(--color-mint-600)"
      blendMode="normal"
      spinDuration={4}
      size={32}
      cornerSize={11}
      thickness={3}
      padding={5}
      dotSize={6}
    />
  );
}
