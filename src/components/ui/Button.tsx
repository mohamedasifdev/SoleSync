import Link from "next/link";
import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

type Variant = "primary" | "secondary" | "light" | "ghost";
type Size = "md" | "lg";

// Hover: a fill rises from below (the ::before layer, coloured per variant)
// and the icon nudges forward. Press: a slight scale down. data-magnetic lets
// the cursor layer pull the button toward a fine pointer.
const base =
  "relative isolate inline-flex items-center justify-center gap-2 overflow-hidden rounded-full font-semibold whitespace-nowrap transition-[background-color,color,box-shadow,scale] duration-300 active:scale-98 disabled:pointer-events-none disabled:opacity-50 before:absolute before:inset-0 before:-z-10 before:translate-y-full before:rounded-[inherit] before:transition-transform before:duration-500 before:ease-fluid hover:before:translate-y-0 [&_svg]:transition-transform [&_svg]:duration-300 hover:[&_svg]:translate-x-0.5";

const variants: Record<Variant, string> = {
  primary: "bg-forest-900 text-white before:bg-forest-700",
  secondary: "bg-white text-forest-900 ring-1 ring-line hover:ring-mint-300 before:bg-mint-100",
  light: "bg-white text-forest-900 before:bg-mint-200",
  ghost: "text-ink-soft hover:text-forest-900 before:bg-mint-100",
};

const sizes: Record<Size, string> = {
  md: "h-10 px-4 text-sm",
  lg: "h-12 px-6 text-base",
};

type StyleProps = { variant?: Variant; size?: Size };

export function buttonClasses({ variant = "primary", size = "md" }: StyleProps, className?: string) {
  return cn(base, variants[variant], sizes[size], className);
}

export function Button({
  variant,
  size,
  className,
  type = "button",
  ...props
}: ComponentProps<"button"> & StyleProps) {
  return <button type={type} data-magnetic="" className={buttonClasses({ variant, size }, className)} {...props} />;
}

export function ButtonLink({
  variant,
  size,
  className,
  ...props
}: ComponentProps<typeof Link> & StyleProps) {
  return <Link data-magnetic="" className={buttonClasses({ variant, size }, className)} {...props} />;
}
