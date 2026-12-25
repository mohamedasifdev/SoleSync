import { cn } from "@/lib/cn";
import "./LatticeLoader.css";

/** When each cell lights, row by row: once around the edge. The middle stays dark. */
const ORBIT = [0, 1, 2, 7, null, 3, 6, 5, 4];
const STEP_MS = 108;
const CYCLE_MS = STEP_MS * 8;

/**
 * SoleSync's loading mark: a ring of dots lighting one after another, in the
 * current text colour. Set its size with a `size-*` class. The place that uses
 * it says what is loading, so it is hidden from screen readers.
 * Adapted from LatticeLoader by React Bits (https://reactbits.dev), without
 * its label, stopwatch and done or error states.
 */
export function LatticeLoader({ className }: { className?: string }) {
  return (
    <span className={cn("lattice-loader", className)} aria-hidden="true">
      {ORBIT.map((unit, i) =>
        unit === null ? (
          <span key={i} data-hole="" />
        ) : (
          // Negative, so every dot is already in its place in the cycle on the first frame.
          <span key={i} style={{ animationDelay: `${unit * STEP_MS - CYCLE_MS}ms` }} />
        ),
      )}
    </span>
  );
}

/** Stands in for a page or a large panel while it loads. Give it the panel's height. */
export function LoadingPanel({ label = "Loading", className }: { label?: string; className?: string }) {
  return (
    <div role="status" aria-label={label} className={cn("flex items-center justify-center rounded-3xl bg-white/70", className)}>
      <LatticeLoader className="size-10 text-mint-600" />
    </div>
  );
}
