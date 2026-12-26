"use client";

import Link from "next/link";
import { useState } from "react";
import { ScanBar } from "@/components/scanner/ScanBar";
import { secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { ItemCodes, type CodeItem } from "./ItemCodes";

/** Scan or type any code to see the item it belongs to. */
export function FindItem({ slug, branchId, can }: { slug: string; branchId: string; can: { manage: boolean; print: boolean } }) {
  const [item, setItem] = useState<CodeItem | null>(null);
  return (
    <>
      <ScanBar
        slug={slug}
        branchId={branchId}
        workflow="lookup"
        enabled={!item}
        hint="Scan any barcode or QR to see its item."
        onItem={(i) => {
          setItem({ id: i.variantId, productId: i.productId, productName: i.productName, articleNumber: i.articleNumber, sku: i.sku, size: i.size, colour: i.colour, internalBarcode: i.internalBarcode });
          return { tone: "good", text: "Found." };
        }}
        unknownAction={(code) =>
          can.manage && (
            <Link href={`/w/${slug}/barcodes/items?link=${encodeURIComponent(code)}`} className={cn(secondarySmall, "shrink-0")}>
              Link to an item
            </Link>
          )
        }
      />
      {item && <ItemCodes key={item.id} slug={slug} item={item} can={can} onClose={() => setItem(null)} />}
    </>
  );
}
