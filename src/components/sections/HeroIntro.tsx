"use client";

import gsap from "gsap";
import { useLayoutEffect, useRef, type ReactNode } from "react";

/**
 * The page's one orchestrated load moment: the product card rises into place,
 * the shoe settles, then the data cards follow. Targets are [data-intro]
 * descendants, pre-hidden by CSS only while JS runs (see globals.css), so the
 * static first frame is complete without JavaScript or with reduced motion.
 */
export function HeroIntro({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;

    const ctx = gsap.context(() => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        const ease = "expo.out";
        gsap
          .timeline({ defaults: { ease, duration: 1.1 } })
          .fromTo(
            "[data-intro='stage']",
            { opacity: 0, y: 48, scale: 0.96 },
            { opacity: 1, y: 0, scale: 1 },
          )
          .fromTo(
            "[data-intro='product']",
            { opacity: 0, x: -64, rotate: -6 },
            { opacity: 1, x: 0, rotate: 0, duration: 1.2 },
            "-=0.8",
          )
          .fromTo(
            "[data-intro='card']",
            { opacity: 0, y: 32 },
            { opacity: 1, y: 0, stagger: 0.1, duration: 0.9 },
            "-=0.9",
          );
      });
      mm.add("(prefers-reduced-motion: reduce)", () => {
        gsap.set("[data-intro]", { opacity: 1 });
      });
    }, root);

    return () => ctx.revert();
  }, []);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
