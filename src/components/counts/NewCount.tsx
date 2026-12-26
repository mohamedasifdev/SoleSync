"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createCountAction, type BarcodeResult } from "@/app/actions/barcodes";
import { Dialog, newRequestKey } from "@/components/inventory/kit";
import { Notice, SelectInput, TextInput, primarySmall, secondarySmall } from "@/components/workspace/ui";

type Option = { value: string; label: string };

export function NewCount({ slug, branches, currentBranch, categories, brands }: { slug: string; branches: { id: string; name: string }[]; currentBranch: string | null; categories: Option[]; brands: Option[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ branchId: currentBranch ?? branches[0].id, scope: "all", scopeId: "", note: "" });
  const [requestKey, setKey] = useState(newRequestKey);
  const [result, setResult] = useState<BarcodeResult | null>(null);
  const [pending, start] = useTransition();
  const list = v.scope === "category" ? categories : brands;
  const create = () =>
    start(async () => {
      const r = await createCountAction(slug, { ...v, requestKey }).catch((): BarcodeResult => ({ ok: false, message: "We couldn't reach the server. Try again." }));
      setResult(r);
      if (!r.ok || !r.id) return;
      setKey(newRequestKey());
      setOpen(false);
      router.push(`/w/${slug}/inventory/counts/${r.id}`);
    });
  return (
    <>
      <button type="button" className={primarySmall} onClick={() => (setResult(null), setOpen(true))}>
        <Plus className="size-4" aria-hidden="true" />
        New count
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="New stock count"
        size="sm"
        footer={
          <>
            <button type="button" className={secondarySmall} onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button type="button" className={primarySmall} disabled={pending} onClick={create}>
              {pending ? "Starting…" : "Start counting"}
            </button>
          </>
        }
      >
        <div className="grid gap-4">
          <SelectInput label="Branch" value={v.branchId} onChange={(e) => setV({ ...v, branchId: e.target.value })} options={branches.map((b) => ({ value: b.id, label: b.name }))} error={result?.fieldErrors?.branchId} />
          <SelectInput
            label="What to count"
            value={v.scope}
            onChange={(e) => setV({ ...v, scope: e.target.value, scopeId: "" })}
            options={[
              { value: "all", label: "All products" },
              { value: "category", label: "One category" },
              { value: "brand", label: "One brand" },
            ]}
          />
          {v.scope !== "all" && <SelectInput label={v.scope === "category" ? "Category" : "Brand"} value={v.scopeId} onChange={(e) => setV({ ...v, scopeId: e.target.value })} options={[{ value: "", label: list.length ? "Choose" : "None yet" }, ...list]} error={result?.fieldErrors?.scopeId} />}
          <TextInput label="Note (optional)" maxLength={200} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />
          {result && !result.ok && !result.fieldErrors && <Notice result={result} />}
        </div>
      </Dialog>
    </>
  );
}
