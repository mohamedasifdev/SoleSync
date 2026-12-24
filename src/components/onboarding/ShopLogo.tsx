import Image from "next/image";
import { cn } from "@/lib/cn";
import { DEFAULT_ACCENT, readableOn, shopInitials } from "@/lib/shop/branding";

const SIZES = {
  sm: { box: "size-9 rounded-xl text-sm", px: 36 },
  md: { box: "size-12 rounded-2xl text-base", px: 48 },
  lg: { box: "size-16 rounded-2xl text-xl", px: 64 },
  xl: { box: "size-24 rounded-3xl text-3xl", px: 96 },
} as const;

/**
 * A shop's logo, or its initials on the shop's accent colour when no logo
 * has been uploaded. Works on server and client.
 */
export function ShopLogo({
  name,
  logoUrl,
  accent,
  size = "md",
  className,
}: {
  name: string;
  logoUrl?: string | null;
  accent?: string;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const s = SIZES[size];
  if (logoUrl) {
    return (
      <span className={cn("relative flex shrink-0 items-center justify-center overflow-hidden bg-white ring-1 ring-line", s.box, className)}>
        <Image
          src={logoUrl}
          alt={`${name || "Shop"} logo`}
          width={s.px * 2}
          height={s.px * 2}
          unoptimized={logoUrl.startsWith("blob:")}
          className="size-full object-contain p-1"
        />
      </span>
    );
  }
  const bg = accent || DEFAULT_ACCENT;
  return (
    <span
      role="img"
      aria-label={`${name || "Shop"} initials logo`}
      className={cn("flex shrink-0 items-center justify-center font-sans font-bold tracking-tight select-none", s.box, className)}
      style={{ backgroundColor: bg, color: readableOn(bg) }}
    >
      {shopInitials(name)}
    </span>
  );
}
