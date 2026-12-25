import Image from "next/image";
import scanner from "../../../public/images/solescan-scanner.webp";
import { StockroomBackdrop } from "./StockroomBackdrop";

/**
 * The SoleScan photo with a decorative overlay: Wi-Fi arcs radiating from the
 * screen on the left, and a scan beam reading a barcode tag on the right.
 * The overlay shares the image's pixel coordinate space (1364 × 2046), so it
 * stays locked to the scanner at every size. The scanner floats with its arcs
 * and beam; the tag is on a box, so it stays still. Motion stops for reduced motion.
 * The backdrop fills the surrounding card, which must be `isolate overflow-hidden`.
 */
export function SoleScanVisual() {
  return (
    <div className="relative mx-auto mt-4 flex h-80 justify-center sm:h-96">
      <StockroomBackdrop className="pointer-events-none absolute inset-y-0 left-1/2 -z-10 aspect-[1364/2046] h-full -translate-x-[calc(50%+1rem)] overflow-visible sm:-translate-x-1/2" />
      <div className="relative aspect-[1364/2046] h-full -translate-x-4 sm:translate-x-0">
        <div className="absolute inset-0 animate-hover">
          <Image
            src={scanner}
            alt="SoleScan concept handheld scanner in emerald green, its screen showing VB-208, UK 8.5, ₹1,499, Connected"
            fill
            sizes="(min-width: 640px) 256px, 214px"
            className="object-contain drop-shadow-[0_24px_24px_rgba(7,35,25,0.25)]"
          />

          <svg
            viewBox="0 0 1364 2046"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 size-full overflow-visible"
          >
            <defs>
              <linearGradient id="solescan-beam" x1="0" x2="1" y1="0" y2="0">
                <stop offset="0" stopColor="#5fcf98" stopOpacity="0.7" />
                <stop offset="1" stopColor="#5fcf98" stopOpacity="0.12" />
              </linearGradient>
            </defs>

            {/* Wi-Fi arcs, left: radiate up and out from the screen corner */}
            <g fill="none" strokeWidth="22" strokeLinecap="round" className="stroke-mint-500">
              <path d="M100 250 A90 90 0 0 1 190 160" className="animate-signal" />
              <path d="M40 250 A150 150 0 0 1 190 100" className="animate-signal [animation-delay:0.3s]" />
              <path d="M-20 250 A210 210 0 0 1 190 40" className="animate-signal [animation-delay:0.6s]" />
            </g>

            {/* Scan beam, right: from the scanner head to the tag */}
            <polygon points="1290,560 1400,440 1400,690" fill="url(#solescan-beam)" className="animate-beam" />
          </svg>
        </div>

        <svg
          viewBox="0 0 1364 2046"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 size-full overflow-visible"
        >
          {/* Barcode tag */}
          <g>
            <rect x="1400" y="370" width="240" height="380" rx="40" className="fill-white stroke-mint-200" strokeWidth="6" />
            <g className="fill-forest-900">
              <rect x="1441" y="440" width="14" height="200" />
              <rect x="1469" y="440" width="9" height="200" />
              <rect x="1492" y="440" width="18" height="200" />
              <rect x="1524" y="440" width="9" height="200" />
              <rect x="1547" y="440" width="14" height="200" />
              <rect x="1575" y="440" width="9" height="200" />
              <rect x="1593" y="440" width="9" height="200" />
            </g>
            <rect x="1441" y="676" width="156" height="18" rx="9" className="fill-mint-300" />
            {/* reading line sweeping over the bars */}
            <rect x="1424" y="436" width="192" height="8" rx="4" className="animate-scan-line fill-mint-500" />
          </g>
        </svg>
      </div>
    </div>
  );
}
