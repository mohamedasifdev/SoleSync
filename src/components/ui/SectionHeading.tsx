import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Reveal } from "./Reveal";
import { SplitHeading } from "./SplitHeading";

type SectionHeadingProps = {
  eyebrow: string;
  title: string;
  description?: ReactNode;
  align?: "left" | "center";
  tone?: "light" | "dark";
  id?: string;
  className?: string;
};

export function SectionHeading({
  eyebrow,
  title,
  description,
  align = "center",
  tone = "light",
  id,
  className,
}: SectionHeadingProps) {
  const dark = tone === "dark";
  return (
    <Reveal
      className={cn(
        "max-w-2xl",
        align === "center" && "mx-auto text-center",
        className,
      )}
    >
      <p
        className={cn(
          "text-sm font-semibold",
          dark ? "text-mint-400" : "text-mint-600",
        )}
      >
        {eyebrow}
      </p>
      <SplitHeading
        id={id}
        className={cn(
          "mt-2 text-3xl font-bold tracking-tight sm:text-4xl",
          dark ? "text-white" : "text-ink",
        )}
      >
        {title}
      </SplitHeading>
      {description && (
        <p
          className={cn(
            "mt-4 text-base sm:text-lg",
            dark ? "text-mint-100/80" : "text-muted",
          )}
        >
          {description}
        </p>
      )}
    </Reveal>
  );
}
