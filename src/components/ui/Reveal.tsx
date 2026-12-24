"use client";

import { motion, type HTMLMotionProps } from "framer-motion";

type RevealProps = HTMLMotionProps<"div"> & {
  /** Delay in seconds, for light staggering within a group. */
  delay?: number;
};

/** Site-wide easing (matches --ease-fluid in globals.css). */
export const FLUID_EASE = [0.32, 0.72, 0, 1] as const;

/** A single, heavy fade-up when the element first enters the viewport. */
export function Reveal({ delay = 0, children, ...props }: RevealProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 32, filter: "blur(8px)" }}
      whileInView={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      viewport={{ once: true, margin: "0px 0px -80px 0px" }}
      transition={{ duration: 0.8, ease: FLUID_EASE, delay }}
      {...props}
    >
      {children}
    </motion.div>
  );
}
