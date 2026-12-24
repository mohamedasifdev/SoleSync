"use client";

import { ImageOff } from "lucide-react";
import Image from "next/image";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { productImageUrl } from "@/lib/inventory/images";

export function Gallery({ images, name }: { images: { id: string; url: string }[]; name: string }) {
  const [at, setAt] = useState(0);
  const current = images[at] ?? images[0];
  if (!current) {
    return (
      <div className="flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-3xl bg-mint-50 text-sm text-muted ring-1 ring-line">
        <ImageOff className="size-8" aria-hidden="true" />
        No images yet
      </div>
    );
  }
  return (
    <div>
      <div className="relative aspect-square overflow-hidden rounded-3xl bg-mint-50 ring-1 ring-line">
        <Image src={productImageUrl(current.url, 900, "limit")!} alt={`${name}, image ${at + 1} of ${images.length}`} fill unoptimized sizes="(min-width: 1024px) 400px, 100vw" className="object-contain" priority />
      </div>
      {images.length > 1 && (
        <ul className="mt-3 flex flex-wrap gap-2" aria-label="More images">
          {images.map((img, i) => (
            <li key={img.id}>
              <button
                type="button"
                onClick={() => setAt(i)}
                aria-label={`Show image ${i + 1}`}
                aria-pressed={i === at}
                className={cn("relative block size-16 overflow-hidden rounded-xl ring-1 focus-visible:outline-2 focus-visible:outline-mint-500", i === at ? "ring-3 ring-forest-700" : "ring-line")}
              >
                <Image src={productImageUrl(img.url, 128)!} alt="" fill unoptimized className="object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
