"use client";

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import { useLayoutEffect, useRef } from "react";

type SplitHeadingProps = {
  as?: "h2" | "h3";
  id?: string;
  className?: string;
  children: string;
};

/**
 * A heading whose words rise out of masks when it scrolls into view.
 * SplitText labels the heading with its full text (aria: "auto"), so screen
 * readers hear the sentence, not the fragments. Server HTML and reduced
 * motion show the plain heading.
 */
export function SplitHeading({ as: Tag = "h2", id, className, children }: SplitHeadingProps) {
  const ref = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    gsap.registerPlugin(ScrollTrigger, SplitText);

    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      const split = SplitText.create(el, { type: "words", mask: "words", wordsClass: "split-word", aria: "auto" });
      gsap.from(split.words, {
        yPercent: 115,
        rotate: 5,
        duration: 1.1,
        ease: "expo.out",
        stagger: 0.05,
        scrollTrigger: { trigger: el, start: "top 88%", once: true },
      });
      return () => split.revert();
    });
    return () => mm.revert();
  }, [children]);

  return (
    <Tag ref={ref} id={id} className={className}>
      {children}
    </Tag>
  );
}
