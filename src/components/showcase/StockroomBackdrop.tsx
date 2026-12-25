/**
 * The scene behind the SoleScan scanner: shoe boxes stacked on a stockroom
 * shelf, slightly out of focus, and a counter in front. Decorative.
 *
 * It uses the scanner photo's pixel coordinates (1364 × 2046) and must be
 * placed over the same area, so that the box being scanned always sits behind
 * the barcode tag. It is drawn far wider than the photo; the card crops it.
 */
const TONES = {
  pale: ["#f4fbf7", "#e2f2e9"],
  light: ["#e3f3ea", "#cfe9dc"],
  mid: ["#cdeadb", "#b7dfcb"],
  deep: ["#b3dfc9", "#9bd2b7"],
  scanned: ["#a9e4c6", "#7ad6a6"],
} as const;
type Tone = keyof typeof TONES;
/** Tone, sideways nudge, and whether the box has a label (none behind the card's own objects). */
type Stacked = [tone: Tone, nudge?: number, label?: false];

const BOX_WIDTH = 748;
const LEFT = -2200;
const WIDTH = 5800;

/** Stacks from the bottom box up. `null` leaves room for the scanned box. */
const SHELVES: { floor: number; height: number; stacks: { x: number; boxes: (Stacked | null)[] }[] }[] = [
  {
    floor: 780,
    height: 440,
    stacks: [
      { x: -1735, boxes: [["mid"], ["light"], ["deep"], ["light"]] },
      { x: -965, boxes: [["light"], ["deep", 10], ["mid", 0, false], ["light"]] },
      { x: -195, boxes: [["pale"], ["light", -12, false], ["mid", 6, false], ["pale"]] },
      { x: 575, boxes: [["light", 0, false], ["mid", 8], ["pale", -8], ["mid"]] },
      { x: 1345, boxes: [null, ["light", 14], ["deep", -6], ["light"]] },
      { x: 2115, boxes: [["mid"], ["pale"], ["light"], ["mid"]] },
      { x: 2885, boxes: [["light"], ["mid"], ["pale"], ["light"]] },
    ],
  },
  {
    floor: 1760,
    height: 410,
    stacks: [
      { x: -1980, boxes: [["light"], ["mid"]] },
      { x: -1210, boxes: [["mid"], ["pale"]] },
      { x: -440, boxes: [["deep"], ["light", 14]] },
      { x: 330, boxes: [["light", 0, false], ["pale", 0, false]] },
      { x: 1100, boxes: [["pale"], ["mid", -10]] },
      { x: 1870, boxes: [["mid", 6], ["light", -4]] },
      { x: 2640, boxes: [["pale"], ["deep"]] },
    ],
  },
];

function ShoeBox({ x, y, height, tone, label }: { x: number; y: number; height: number; tone: Tone; label?: boolean }) {
  const lid = Math.round(height * 0.28);
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x="8" y="20" width={BOX_WIDTH - 16} height={height - 20} fill={`url(#stockroom-${tone})`} />
      <rect width={BOX_WIDTH} height={lid} rx="12" fill={TONES[tone][0]} />
      <rect x="8" y={lid} width={BOX_WIDTH - 16} height="22" className="fill-forest-900" opacity="0.1" />
      {label && <use href="#stockroom-label" x="58" y={lid + 52} />}
    </g>
  );
}

export function StockroomBackdrop({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 1364 2046" aria-hidden="true" className={className}>
      <defs>
        {Object.entries(TONES).map(([tone, [from, to]]) => (
          <linearGradient key={tone} id={`stockroom-${tone}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={from} />
            <stop offset="1" stopColor={to} />
          </linearGradient>
        ))}
        <linearGradient id="stockroom-wall" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#a5d6bc" />
          <stop offset="1" stopColor="#8fc9ab" />
        </linearGradient>
        <linearGradient id="stockroom-shade" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#0c3427" stopOpacity="0.26" />
          <stop offset="1" stopColor="#0c3427" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="stockroom-counter" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#dcf0e6" />
          <stop offset="0.45" stopColor="#f6fbf8" />
          <stop offset="1" stopColor="#fff" />
        </linearGradient>
        {/* Light behind the scanner, so the dark device stands clear of the shelf */}
        <radialGradient id="stockroom-backlight" cx="640" cy="760" r="1500" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#f3faf6" stopOpacity="0.7" />
          <stop offset="0.5" stopColor="#f3faf6" stopOpacity="0.35" />
          <stop offset="1" stopColor="#f3faf6" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="stockroom-glow">
          <stop offset="0" stopColor="#5fcf98" stopOpacity="0.5" />
          <stop offset="1" stopColor="#5fcf98" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="stockroom-shadow">
          <stop offset="0" stopColor="#0c3427" stopOpacity="0.34" />
          <stop offset="0.55" stopColor="#0c3427" stopOpacity="0.12" />
          <stop offset="1" stopColor="#0c3427" stopOpacity="0" />
        </radialGradient>
        <g id="stockroom-label">
          <rect width="180" height="205" rx="14" fill="#fff" opacity="0.75" />
          <path d="M28 24v94M44 24v94M58 24v94M84 24v94M96 24v94M116 24v94M134 24v94M148 24v94" className="stroke-forest-900" strokeWidth="9" opacity="0.22" />
          <rect x="22" y="142" width="100" height="15" rx="7" className="fill-mint-500" opacity="0.4" />
        </g>
      </defs>

      <rect x={LEFT} y="-900" width={WIDTH} height="2700" fill="url(#stockroom-wall)" />
      <g style={{ filter: "blur(5px)" }}>
        {SHELVES.map(({ floor, height, stacks }) =>
          stacks.map(({ x, boxes }) =>
            boxes.map((b, i) => b && <ShoeBox key={`${floor}-${x}-${i}`} x={x + (b[1] ?? 0)} y={floor - height * (i + 1)} height={height - 6} tone={b[0]} label={b[2] !== false} />),
          ),
        )}
        {/* Shelf board and the shade under it */}
        <rect x={LEFT} y="780" width={WIDTH} height="52" fill="#fbfefc" />
        <rect x={LEFT} y="832" width={WIDTH} height="14" fill="#86c6a7" />
        <rect x={LEFT} y="846" width={WIDTH} height="150" fill="url(#stockroom-shade)" />
      </g>
      <rect x={LEFT} y="-900" width={WIDTH} height="2700" fill="url(#stockroom-backlight)" />

      {/* The box being scanned: in focus */}
      <circle cx="1720" cy="560" r="760" fill="url(#stockroom-glow)" />
      <ShoeBox x={1345} y={340} height={434} tone="scanned" />

      {/* Counter, with the scanner's shadow on it */}
      <rect x={LEFT} y="1760" width={WIDTH} height="1400" fill="url(#stockroom-counter)" />
      <rect x={LEFT} y="1754" width={WIDTH} height="12" fill="#fff" />
      <ellipse cx="640" cy="2000" rx="620" ry="120" fill="url(#stockroom-shadow)" className="origin-center animate-hover-shadow [transform-box:fill-box]" />
    </svg>
  );
}
