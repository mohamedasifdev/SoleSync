"use client";

import gsap from "gsap";
import { SplitText } from "gsap/SplitText";
import { useLayoutEffect, useRef, type ReactNode } from "react";

/**
 * The page's load moment, as one timeline: the badge drops in, the headline
 * words rise out of masks, the copy and actions follow, and the product card
 * settles alongside. Targets are [data-intro] descendants, pre-hidden by CSS
 * only while JS runs (see globals.css, with a 3s fallback), so the static
 * first frame is complete without JavaScript or with reduced motion. If the
 * fallback came first, the intro is skipped.
 */
export function HeroIntro({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    gsap.registerPlugin(SplitText);

    const ctx = gsap.context(() => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        const items = [...root.querySelectorAll<HTMLElement>("[data-intro]")];
        // On a slow connection the CSS fallback has already shown the hero. Hiding
        // it again to play the intro would look like the page loading twice.
        if (items.some((el) => getComputedStyle(el).opacity !== "0")) return;
        // From here the timeline shows each part; the fallback would cut in halfway.
        for (const el of items) el.style.animation = "none";

        const title = root.querySelector<HTMLElement>("[data-intro='title']");
        const split = title
          ? SplitText.create(title, { type: "words", mask: "words", wordsClass: "split-word", aria: "auto" })
          : null;
        if (title) gsap.set(title, { opacity: 1 });

        const tl = gsap.timeline({ defaults: { ease: "expo.out" } });
        tl.fromTo("[data-intro='badge']", { opacity: 0, y: -16 }, { opacity: 1, y: 0, duration: 0.8 }, 0.1);
        if (split) {
          tl.fromTo(
            split.words,
            { yPercent: 115, rotate: 6 },
            { yPercent: 0, rotate: 0, duration: 1.3, stagger: 0.07 },
            0.2,
          );
        }
        tl.fromTo(
          "[data-intro='fade']",
          { opacity: 0, y: 24, filter: "blur(6px)" },
          { opacity: 1, y: 0, filter: "blur(0px)", duration: 1, stagger: 0.09, clearProps: "filter" },
          0.65,
        )
          .fromTo(
            "[data-intro='stage']",
            { opacity: 0, y: 48, scale: 0.96 },
            { opacity: 1, y: 0, scale: 1, duration: 1.1 },
            0.3,
          )
          .fromTo(
            "[data-intro='product']",
            { opacity: 0, x: -64, rotate: -6 },
            { opacity: 1, x: 0, rotate: 0, duration: 1.2 },
            0.6,
          )
          .fromTo(
            "[data-intro='card']",
            { opacity: 0, y: 32 },
            { opacity: 1, y: 0, stagger: 0.1, duration: 0.9 },
            0.8,
          );

        return () => {
          split?.revert();
          for (const el of items) el.style.animation = "";
        };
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
