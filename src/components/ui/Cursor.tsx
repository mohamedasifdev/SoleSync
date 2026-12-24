"use client";

import gsap from "gsap";
import { useEffect, useRef, useState } from "react";

const INTERACTIVE = "a, button, [role='tab'], [role='radio'], [data-cursor]";
const QUERY = "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)";

/**
 * A dot that tracks the pointer and a ring that trails it. The ring grows
 * over links and buttons and tightens on press. It also drives two hover
 * effects: [data-magnetic] elements lean toward the pointer, and
 * [data-spotlight] cards get --mx/--my for a glow that follows it.
 * Only on mouse-type pointers without reduced motion; touch keeps the
 * native behaviour.
 */
export function Cursor() {
  const dot = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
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

  useEffect(() => {
    const d = dot.current;
    const r = ring.current;
    if (!enabled || !d || !r) return;
    const root = document.documentElement;
    root.classList.add("custom-cursor");

    const dx = gsap.quickTo(d, "x", { duration: 0.12, ease: "power3.out" });
    const dy = gsap.quickTo(d, "y", { duration: 0.12, ease: "power3.out" });
    const rx = gsap.quickTo(r, "x", { duration: 0.5, ease: "power3.out" });
    const ry = gsap.quickTo(r, "y", { duration: 0.5, ease: "power3.out" });
    let hovering = false;
    let visible = false;

    const show = (on: boolean) => {
      if (on === visible) return;
      visible = on;
      gsap.to([d, r], { opacity: on ? 1 : 0, duration: 0.25 });
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      if (!visible) {
        gsap.set([d, r], { x: e.clientX, y: e.clientY });
      }
      show(true);
      dx(e.clientX);
      dy(e.clientY);
      rx(e.clientX);
      ry(e.clientY);
      const over = e.target instanceof Element && e.target.closest(INTERACTIVE) !== null;
      if (over !== hovering) {
        hovering = over;
        gsap.to(r, { scale: over ? 1.9 : 1, backgroundColor: over ? "rgb(95 207 152 / 0.18)" : "rgb(95 207 152 / 0)", duration: 0.35, ease: "power3.out" });
        gsap.to(d, { scale: over ? 0 : 1, duration: 0.25 });
      }
    };
    const onDown = () => gsap.to(r, { scale: hovering ? 1.5 : 0.7, duration: 0.2 });
    const onUp = () => gsap.to(r, { scale: hovering ? 1.9 : 1, duration: 0.35, ease: "back.out(2)" });
    const onLeave = () => show(false);

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("pointerup", onUp);
    root.addEventListener("pointerleave", onLeave);
    return () => {
      root.classList.remove("custom-cursor");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      root.removeEventListener("pointerleave", onLeave);
      gsap.killTweensOf([d, r]);
    };
  }, [enabled]);

  if (!enabled) return null;
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-100">
      <div
        ref={ring}
        className="absolute -top-5 -left-5 size-10 rounded-full border-2 border-mint-500 opacity-0"
      />
      <div ref={dot} className="absolute -top-1 -left-1 size-2 rounded-full bg-mint-500 opacity-0" />
    </div>
  );
}
