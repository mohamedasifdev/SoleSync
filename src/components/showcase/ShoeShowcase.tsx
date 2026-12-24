"use client";

import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from "framer-motion";
import Image from "next/image";
import type { PointerEvent, ReactNode } from "react";
import shoe from "../../../public/images/solesync-shoe.png";
import { cn } from "@/lib/cn";

type ShoeShowcaseProps = {
  className?: string;
  /** Hero use: preload the image as the LCP candidate. */
  preload?: boolean;
  /** Content laid over the stage, e.g. product name and price. */
  children?: ReactNode;
  sizes?: string;
};

/**
 * Product render presented like a looping product film: the shoe floats,
 * its ground shadow breathes, a glow ring turns slowly and a light sweep passes
 * over the stage. On pointer devices the shoe tilts toward the cursor.
 * All motion stops for visitors who prefer reduced motion.
 */
export function ShoeShowcase({ className, preload = false, children, sizes }: ShoeShowcaseProps) {
  const reduce = useReducedMotion();
  const px = useMotionValue(0);
  const py = useMotionValue(0);
  const spring = { stiffness: 120, damping: 18, mass: 0.6 };
  const rotateY = useSpring(useTransform(px, [-0.5, 0.5], [-10, 10]), spring);
  const rotateX = useSpring(useTransform(py, [-0.5, 0.5], [8, -8]), spring);
  const shiftX = useSpring(useTransform(px, [-0.5, 0.5], [-12, 12]), spring);

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (reduce || e.pointerType !== "mouse") return;
    const r = e.currentTarget.getBoundingClientRect();
    px.set((e.clientX - r.left) / r.width - 0.5);
    py.set((e.clientY - r.top) / r.height - 0.5);
  };
  const onLeave = () => {
    px.set(0);
    py.set(0);
  };

  return (
    <div
      className={cn("relative isolate perspective-distant", className)}
      onPointerMove={onMove}
      onPointerLeave={onLeave}
    >
      {/* rotating glow ring */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 flex items-center justify-center">
        <div className="aspect-square w-[78%] max-w-md animate-spin-slow rounded-full bg-[conic-gradient(from_0deg,rgb(95_207_152/0.0),rgb(95_207_152/0.55),rgb(255_255_255/0.15),rgb(95_207_152/0.0))] opacity-70 blur-2xl" />
        <div className="absolute aspect-square w-[52%] max-w-xs rounded-full bg-white/10 ring-1 ring-white/20" />
      </div>

      {/* light sweep */}
      <div aria-hidden="true" className="pointer-events-none absolute -top-1/2 -bottom-1/2 left-0 -z-10 w-1/3 animate-sweep bg-linear-to-r from-transparent via-white/12 to-transparent" />

      {children}

      <div className="relative flex h-full items-center justify-center">
        {/* ground shadow */}
        <div
          aria-hidden="true"
          className="absolute bottom-[6%] h-6 w-[58%] animate-float-shadow rounded-[50%] bg-forest-950/60 blur-xl"
        />
        <motion.div style={{ rotateX, rotateY, x: shiftX }} className="relative h-full w-full transform-3d">
          <div className="relative h-full w-full animate-float">
            <div className="relative h-full w-full scale-95">
            <Image
              src={shoe}
              alt="SoleSync running shoe in white, mint and emerald green"
              fill
              preload={preload}
              fetchPriority={preload ? "high" : undefined}
              sizes={sizes ?? "(min-width: 1280px) 560px, (min-width: 640px) 520px, 90vw"}
              className="object-contain drop-shadow-[0_30px_30px_rgba(7,35,25,0.35)]"
            />
            </div>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
