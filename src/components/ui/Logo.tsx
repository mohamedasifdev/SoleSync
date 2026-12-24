import Image from "next/image";
import Link from "next/link";
import { cn } from "@/lib/cn";
import logo from "../../../public/images/solesync-logo.svg";
import logoLight from "../../../public/images/solesync-logo-light.svg";

type LogoProps = {
  className?: string;
  /** Light text and the light mark, for dark forest surfaces. */
  inverted?: boolean;
  /** Load immediately: for headers, where the mark is above the fold. */
  eager?: boolean;
};

/**
 * The SoleSync sole mark. Its height sets the size (width follows the
 * artwork's ~2.4:1 ratio). `light` swaps the dark green for pale mint so
 * the mark stays visible on dark surfaces. SVG: served as-is, sharp at any size.
 */
export function LogoMark({ className, light = false, eager = false }: { className?: string; light?: boolean; eager?: boolean }) {
  return (
    <Image
      src={light ? logoLight : logo}
      alt=""
      aria-hidden="true"
      unoptimized
      loading={eager ? "eager" : undefined}
      className={cn("h-8 w-auto shrink-0", className)}
    />
  );
}

export function Logo({ className, inverted = false, eager = false }: LogoProps) {
  return (
    <Link href="/" aria-label="SoleSync home" className={cn("inline-flex items-center gap-2 rounded-lg", className)}>
      <LogoMark light={inverted} eager={eager} />
      <span className={cn("text-lg font-bold tracking-tight", inverted ? "text-white" : "text-ink")}>
        Sole<span className="text-sync">Sync</span>
      </span>
    </Link>
  );
}
