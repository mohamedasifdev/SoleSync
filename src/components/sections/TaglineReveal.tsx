"use client";

import gsap from "gsap";
import { CustomEase } from "gsap/CustomEase";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useLayoutEffect, useRef } from "react";
import { Container } from "@/components/ui/Container";

const lines = [
  "Every pair on your shelf, every size in your stockroom, every bill at your counter.",
  "Every step, perfectly synced.",
];

/**
 * A scroll-scrubbed statement: words light up in reading order as the
 * section crosses the viewport. Server HTML and reduced motion show the
 * statement at full strength; screen readers get the unsplit sentence.
 */
export function TaglineReveal() {
  const ref = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    gsap.registerPlugin(ScrollTrigger, CustomEase);

    const ctx = gsap.context(() => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        const ease = CustomEase.create("fluid", "0.32,0.72,0,1");
        gsap.fromTo(
          "[data-word]",
          { opacity: 0.2 },
          {
            opacity: 1,
            ease,
            stagger: 0.08,
            scrollTrigger: { trigger: root, start: "top 75%", end: "bottom 55%", scrub: 0.6 },
          },
        );
      });
    }, root);

    return () => ctx.revert();
  }, []);

  return (
    <section ref={ref} aria-label="What SoleSync keeps in step" className="py-20 sm:py-24 lg:py-32">
      <Container>
        <p className="sr-only">{lines.join(" ")}</p>
        <div aria-hidden="true" className="mx-auto max-w-[680px] text-3xl leading-tight font-bold tracking-tight text-ink sm:text-4xl lg:text-5xl">
          {lines.map((line, i) => (
            <p key={line} className={i > 0 ? "mt-6 text-forest-600" : undefined}>
              {line.split(" ").map((word, j) => (
                <span key={j} data-word className="inline-block whitespace-pre">
                  {word}{" "}
                </span>
              ))}
            </p>
          ))}
        </div>
      </Container>
    </section>
  );
}
