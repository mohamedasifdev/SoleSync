"use client";

import { AlertCircle, ArrowLeft, ArrowRight, ImagePlus, Star, Trash2 } from "lucide-react";
import Image from "next/image";
import { useRef, useState } from "react";
import { discardImageAction } from "@/app/actions/inventory";
import { cn } from "@/lib/cn";
import { MAX_PRODUCT_IMAGES, PRODUCT_IMAGE_ACCEPT, PRODUCT_IMAGE_MAX_BYTES } from "@/lib/inventory/constants";
import { productImageUrl } from "@/lib/inventory/images";
import { LatticeLoader } from "@/components/ui/LatticeLoader";

export type FormImage = { key: string; id: string | null; url: string | null; preview: string | null; progress: number; error: string | null; fresh: boolean; file?: File };

/**
 * Product images: upload with real progress (XHR to the upload route), the
 * first image is the primary one, reorder, retry, remove. Images uploaded
 * here are only attached to the product when the form is saved.
 */
export function ImageUploader({ slug, images, onChange, error }: { slug: string; images: FormImage[]; onChange: (update: (prev: FormImage[]) => FormImage[]) => void; error?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const uploading = images.some((i) => !i.id && !i.error);

  function upload(item: FormImage) {
    const file = item.file!;
    const data = new FormData();
    data.append("image", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/w/${slug}/products/images`);
    xhr.responseType = "json";
    const patch = (p: Partial<FormImage>) => onChange((prev) => prev.map((i) => (i.key === item.key ? { ...i, ...p } : i)));
    xhr.upload.onprogress = (e) => e.lengthComputable && patch({ progress: Math.round((e.loaded / e.total) * 100) });
    xhr.onload = () => {
      const body = xhr.response as { ok?: boolean; message?: string; image?: { id: string; url: string } } | null;
      if (xhr.status === 200 && body?.ok && body.image) patch({ id: body.image.id, url: body.image.url, progress: 100, error: null });
      else patch({ error: body?.message ?? (xhr.status === 413 ? "The image is too large." : "The image could not be uploaded. Try again."), progress: 0 });
    };
    xhr.onerror = () => patch({ error: "The upload stopped. Check your connection and try again.", progress: 0 });
    xhr.send(data);
  }

  function addFiles(files: FileList | null) {
    if (!files?.length) return;
    setNotice(null);
    const room = MAX_PRODUCT_IMAGES - images.length;
    const list = [...files].slice(0, Math.max(0, room));
    if (files.length > room) setNotice(`Up to ${MAX_PRODUCT_IMAGES} images per product; ${files.length - Math.max(0, room)} not added.`);
    const items: FormImage[] = [];
    for (const file of list) {
      const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const bad = !(PRODUCT_IMAGE_ACCEPT as readonly string[]).includes(file.type)
        ? "Use a PNG, JPG or WebP image."
        : file.size > PRODUCT_IMAGE_MAX_BYTES
          ? `${file.name} is larger than 5 MB.`
          : null;
      items.push({ key, id: null, url: null, preview: URL.createObjectURL(file), progress: 0, error: bad, fresh: true, file });
    }
    onChange((prev) => [...prev, ...items]);
    for (const item of items) if (!item.error) upload(item);
  }

  function remove(item: FormImage) {
    if (item.preview) URL.revokeObjectURL(item.preview);
    onChange((prev) => prev.filter((i) => i.key !== item.key));
    // Uploaded in this form and never saved: delete it now rather than waiting for the cleanup.
    if (item.fresh && item.id) void discardImageAction(slug, item.id);
  }

  function move(index: number, to: number) {
    onChange((prev) => {
      const next = [...prev];
      const [it] = next.splice(index, 1);
      next.splice(to, 0, it);
      return next;
    });
  }

  return (
    <div>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Product images">
        {images.map((img, i) => {
          const src = img.url ? productImageUrl(img.url, 320) : img.preview;
          const busy = !img.id && !img.error;
          return (
            <li key={img.key} className={cn("relative overflow-hidden rounded-2xl bg-mint-50 ring-1", img.error ? "ring-critical" : i === 0 ? "ring-2 ring-forest-700" : "ring-line")}>
              <div className="relative aspect-square">
                {src && <Image src={src} alt={i === 0 ? "Primary image" : `Image ${i + 1}`} fill unoptimized sizes="200px" className={cn("object-cover", busy && "opacity-60")} />}
                {busy && (
                  <div className="absolute inset-x-3 bottom-3" role="progressbar" aria-label="Uploading" aria-valuenow={img.progress} aria-valuemin={0} aria-valuemax={100}>
                    <div className="h-1.5 overflow-hidden rounded-full bg-white/80">
                      <div className="h-full rounded-full bg-forest-700 transition-[width]" style={{ width: `${Math.max(4, img.progress)}%` }} />
                    </div>
                    <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-forest-900">
                      <LatticeLoader className="size-3" />
                      {img.progress < 100 ? `Uploading ${img.progress}%` : "Processing…"}
                    </p>
                  </div>
                )}
                {i === 0 && img.id && <span className="absolute top-2 left-2 rounded-full bg-forest-900 px-2 py-0.5 text-[11px] font-semibold text-white">Primary</span>}
              </div>
              {img.error && (
                <p role="alert" className="flex items-start gap-1 bg-critical-soft px-2 py-1.5 text-xs text-critical">
                  <AlertCircle className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                  {img.error}
                </p>
              )}
              <div className="flex items-center justify-between gap-1 border-t border-line bg-white px-1.5 py-1">
                <div className="flex">
                  {img.id && i > 0 && (
                    <IconBtn label="Make primary" onClick={() => move(i, 0)}>
                      <Star className="size-3.5" aria-hidden="true" />
                    </IconBtn>
                  )}
                  {i > 0 && (
                    <IconBtn label="Move earlier" onClick={() => move(i, i - 1)}>
                      <ArrowLeft className="size-3.5" aria-hidden="true" />
                    </IconBtn>
                  )}
                  {i < images.length - 1 && (
                    <IconBtn label="Move later" onClick={() => move(i, i + 1)}>
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                    </IconBtn>
                  )}
                </div>
                <div className="flex">
                  {img.error && img.file && !img.error.startsWith("Use ") && !img.error.includes("larger") && (
                    <button
                      type="button"
                      className="rounded-md px-2 text-xs font-semibold text-forest-800 hover:bg-mint-50"
                      onClick={() => {
                        onChange((prev) => prev.map((x) => (x.key === img.key ? { ...x, error: null, progress: 0 } : x)));
                        upload(img);
                      }}
                    >
                      Retry
                    </button>
                  )}
                  <IconBtn label="Remove image" onClick={() => remove(img)} danger disabled={busy}>
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </IconBtn>
                </div>
              </div>
            </li>
          );
        })}
        {images.length < MAX_PRODUCT_IMAGES && (
          <li>
            <button
              type="button"
              onClick={() => input.current?.click()}
              className="flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-mint-300 bg-white text-sm font-semibold text-forest-800 transition-colors hover:border-forest-600 hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500"
            >
              <ImagePlus className="size-6" aria-hidden="true" />
              {images.length ? "Add more" : "Add images"}
            </button>
          </li>
        )}
      </ul>
      <input ref={input} type="file" multiple accept={PRODUCT_IMAGE_ACCEPT.join(",")} className="sr-only" tabIndex={-1} aria-label="Choose product images" onChange={(e) => (addFiles(e.target.files), (e.target.value = ""))} />
      <p className="mt-2 text-xs text-muted">
        PNG, JPG or WebP, up to 5 MB each, up to {MAX_PRODUCT_IMAGES} images. The first image is shown in lists and on bills. {uploading && <span className="font-semibold text-ink-soft">Wait for uploads to finish before saving.</span>}
      </p>
      {(notice || error) && (
        <p role="alert" className="mt-1.5 text-sm font-medium text-critical">
          {error ?? notice}
        </p>
      )}
    </div>
  );
}

function IconBtn({ label, onClick, children, danger, disabled }: { label: string; onClick: () => void; children: React.ReactNode; danger?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={cn("inline-flex size-8 items-center justify-center rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-mint-500 disabled:opacity-40", danger ? "text-critical hover:bg-critical-soft" : "text-ink-soft hover:bg-mint-50")}
    >
      {children}
    </button>
  );
}
