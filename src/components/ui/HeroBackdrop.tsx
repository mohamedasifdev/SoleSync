/** Soft, flowing mint shapes behind the hero (inspired by the reference backdrop). Decorative. */
export function HeroBackdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
      <svg
        className="absolute -top-24 left-1/2 h-[46rem] w-[110rem] -translate-x-1/2"
        viewBox="0 0 1760 736"
        preserveAspectRatio="xMidYMin slice"
        fill="none"
      >
        <path
          d="M0 420 C260 300 420 520 720 430 C1020 340 1120 120 1420 160 C1580 180 1690 260 1760 300 L1760 0 L0 0 Z"
          fill="#d4ecdf"
          opacity="0.55"
        />
        <path
          d="M0 520 C300 420 520 600 820 500 C1120 400 1220 220 1500 250 C1630 264 1710 320 1760 360"
          stroke="#a6dcc0"
          strokeWidth="1.5"
          opacity="0.35"
        />
        <path
          d="M0 560 C320 470 540 650 850 545 C1150 445 1260 270 1520 300 C1640 314 1715 365 1760 400"
          stroke="#a6dcc0"
          strokeWidth="1"
          opacity="0.25"
        />
      </svg>
      {/* fade the shapes into the page canvas */}
      <div className="absolute inset-x-0 bottom-0 h-40 bg-linear-to-b from-transparent to-canvas" />
    </div>
  );
}
