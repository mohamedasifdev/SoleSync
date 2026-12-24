"use client";

import { Archive, ArchiveRestore, Copy, Pencil, Power, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteProductAction, duplicateProductAction, setProductStatusAction, type InventoryResult } from "@/app/actions/inventory";
import { Notice, TextInput, dangerSmall, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { Dialog } from "./kit";

type Status = "active" | "inactive" | "archived";

/** Owner actions on a product. Every one is checked again on the server. */
export function ProductActions({ slug, productId, name, articleNumber, status, hasHistory }: { slug: string; productId: string; name: string; articleNumber: string; status: Status; hasHistory: boolean }) {
  const router = useRouter();
  const [dialog, setDialog] = useState<null | "duplicate" | "archive" | "delete">(null);
  const [result, setResult] = useState<InventoryResult | null>(null);
  const [pending, start] = useTransition();
  const [copy, setCopy] = useState({ articleNumber: `${articleNumber}-COPY`, name: `${name} (copy)` });
  const go = (action: () => Promise<InventoryResult>, after?: (r: InventoryResult) => void) =>
    start(async () => {
      try {
        const r = await action();
        setResult(r);
        if (r.ok) after?.(r);
      } catch {
        setResult({ ok: false, message: "We couldn't reach the server. Try again." });
      }
    });
  const close = () => {
    setDialog(null);
    setResult(null);
  };
  const base = `/w/${slug}/products`;

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {status !== "archived" && (
          <Link href={`${base}/${productId}/edit`} className={primarySmall}>
            <Pencil className="size-4" aria-hidden="true" />
            Edit
          </Link>
        )}
        <button type="button" className={secondarySmall} onClick={() => setDialog("duplicate")}>
          <Copy className="size-4" aria-hidden="true" />
          Duplicate
        </button>
        {status === "active" && (
          <button type="button" className={secondarySmall} disabled={pending} onClick={() => go(() => setProductStatusAction(slug, productId, "inactive"))}>
            <Power className="size-4" aria-hidden="true" />
            Mark inactive
          </button>
        )}
        {status === "inactive" && (
          <button type="button" className={secondarySmall} disabled={pending} onClick={() => go(() => setProductStatusAction(slug, productId, "active"))}>
            <Power className="size-4" aria-hidden="true" />
            Mark active
          </button>
        )}
        {status === "archived" ? (
          <button type="button" className={secondarySmall} disabled={pending} onClick={() => go(() => setProductStatusAction(slug, productId, "active"))}>
            <ArchiveRestore className="size-4" aria-hidden="true" />
            Restore
          </button>
        ) : (
          <button type="button" className={secondarySmall} onClick={() => setDialog("archive")}>
            <Archive className="size-4" aria-hidden="true" />
            Archive
          </button>
        )}
        {!hasHistory && (
          <button type="button" className={dangerSmall} onClick={() => setDialog("delete")}>
            <Trash2 className="size-4" aria-hidden="true" />
            Delete
          </button>
        )}
      </div>
      {!dialog && <Notice result={result} className="mt-3" />}

      <Dialog
        open={dialog === "duplicate"}
        onClose={close}
        title="Duplicate product"
        description="Copies the details, prices, sizes and colours. The copy gets new SKUs and starts with no stock and no images."
        footer={
          <>
            <button type="button" className={secondarySmall} onClick={close}>
              Cancel
            </button>
            <button
              type="button"
              className={primarySmall}
              disabled={pending}
              onClick={() => go(() => duplicateProductAction(slug, productId, copy), (r) => r.productId && router.push(`${base}/${r.productId}/edit`))}
            >
              {pending ? "Creating…" : "Create copy"}
            </button>
          </>
        }
      >
        <div className="grid gap-4">
          <TextInput label="Article number for the copy" value={copy.articleNumber} error={result?.fieldErrors?.articleNumber} onChange={(e) => setCopy((c) => ({ ...c, articleNumber: e.target.value }))} />
          <TextInput label="Name" value={copy.name} error={result?.fieldErrors?.name} onChange={(e) => setCopy((c) => ({ ...c, name: e.target.value }))} />
          {result && !result.ok && !result.fieldErrors && <Notice result={result} />}
        </div>
      </Dialog>

      <Dialog
        open={dialog === "archive"}
        onClose={close}
        size="sm"
        title={`Archive ${name}?`}
        description="Archived products are hidden from the product list and cannot be sold. Stock records and history are kept, and you can restore it at any time."
        footer={
          <>
            <button type="button" className={secondarySmall} onClick={close}>
              Cancel
            </button>
            <button type="button" className={cn(primarySmall)} disabled={pending} onClick={() => go(() => setProductStatusAction(slug, productId, "archived"), () => setDialog(null))}>
              {pending ? "Archiving…" : "Archive"}
            </button>
          </>
        }
      >
        {result && !result.ok ? <Notice result={result} /> : <p className="text-sm text-ink-soft">Article {articleNumber}.</p>}
      </Dialog>

      <Dialog
        open={dialog === "delete"}
        onClose={close}
        size="sm"
        title={`Delete ${name}?`}
        description="This product has never had stock, so it can be deleted permanently with its sizes, colours and images. This cannot be undone."
        footer={
          <>
            <button type="button" className={secondarySmall} onClick={close}>
              Cancel
            </button>
            <button
              type="button"
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-critical px-3.5 text-sm font-semibold text-white hover:bg-critical/90 disabled:opacity-50"
              disabled={pending}
              onClick={() => go(() => deleteProductAction(slug, productId), () => router.push(base))}
            >
              {pending ? "Deleting…" : "Delete permanently"}
            </button>
          </>
        }
      >
        {result && !result.ok ? <Notice result={result} /> : <p className="text-sm text-ink-soft">Article {articleNumber}.</p>}
      </Dialog>
    </>
  );
}
