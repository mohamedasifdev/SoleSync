import { cn } from "@/lib/cn";

/** Concept illustration of the proposed SoleScan handheld scanner. Decorative. */
export function SoleScanDevice({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 360 300" aria-hidden="true" className={cn("w-full", className)}>
      <defs>
        <linearGradient id="scan-body" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#175a43" />
          <stop offset="1" stopColor="#072319" />
        </linearGradient>
        <linearGradient id="scan-beam" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#5fcf98" stopOpacity="0.55" />
          <stop offset="1" stopColor="#5fcf98" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* wireless arcs */}
      <g fill="none" stroke="#2fbf7b" strokeWidth="3" strokeLinecap="round">
        <path d="M70 70 a30 30 0 0 1 30 -30" opacity="0.9" />
        <path d="M56 70 a44 44 0 0 1 44 -44" opacity="0.55" />
        <path d="M42 70 a58 58 0 0 1 58 -58" opacity="0.3" />
      </g>

      {/* beam to barcode label */}
      <path d="M216 118 L322 84 L322 172 Z" fill="url(#scan-beam)" />

      {/* barcode tag */}
      <g transform="translate(296 92)">
        <rect width="52" height="72" rx="8" fill="#ffffff" stroke="#cdeadb" />
        <g fill="#0c3427">
          <rect x="9" y="12" width="3" height="34" />
          <rect x="15" y="12" width="2" height="34" />
          <rect x="20" y="12" width="4" height="34" />
          <rect x="27" y="12" width="2" height="34" />
          <rect x="32" y="12" width="3" height="34" />
          <rect x="38" y="12" width="2" height="34" />
          <rect x="42" y="12" width="2" height="34" />
        </g>
        <rect x="9" y="54" width="34" height="4" rx="2" fill="#a6dcc0" />
      </g>

      {/* handle */}
      <path d="M118 150 L150 150 L172 266 C174 278 166 286 154 286 L140 286 C128 286 120 278 118 266 Z" fill="#0c3427" />
      <rect x="128" y="196" width="22" height="34" rx="6" fill="#2fbf7b" />

      {/* head */}
      <rect x="70" y="84" width="152" height="80" rx="26" fill="url(#scan-body)" />
      <rect x="206" y="102" width="14" height="44" rx="7" fill="#5fcf98" />

      {/* screen */}
      <rect x="88" y="98" width="98" height="52" rx="12" fill="#e6f4ec" />
      <text x="98" y="118" fontSize="11" fontWeight="700" fill="#0c3427" fontFamily="inherit">VB-208</text>
      <text x="98" y="134" fontSize="9" fill="#3d4f47" fontFamily="inherit">UK 8.5 · ₹1,499</text>
      <circle cx="172" cy="113" r="7" fill="#1f9d62" />
      <path d="M168.5 113 l2.5 2.5 l4.5 -5" stroke="#ffffff" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
