import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

export function Container({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("mx-auto w-full max-w-7xl px-4 sm:px-8", className)} {...props} />;
}

type SectionProps = ComponentProps<"section">;

export function Section({ className, ...props }: SectionProps) {
  return <section className={cn("py-20 sm:py-24", className)} {...props} />;
}
