"use client";

import { Camera, Crop as CropIcon, ImageOff, ImageUp, Info, ReceiptText, RefreshCw, SearchX, Trash2 } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Swatch } from "@/components/inventory/kit";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { inputClass, primarySmall, secondarySmall, smallButton } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { formatPaise, rupeesToPaise, SIZE_SYSTEMS, sizeSystemLabel } from "@/lib/inventory/constants";
import { productImageUrl } from "@/lib/inventory/images";
import { LIKENESS, MAX_PHOTO_BYTES, PHOTO_NOTES, toBase64, VISION, type Likeness, type PhotoNote, type VisualHit } from "@/lib/visual/model";
import { EYE_TEXT, EyeError, load, look, stop, type Crop } from "./eye";
import { PhotoCamera } from "./PhotoCamera";

type Option = { value: string; label: string };
export type SearchChoices = { categories: Option[]; brands: Option[]; branches: Option[] };
/** A product to find others like. url: its picture, for when it was not prepared yet. */
export type LikeProduct = { id: string; name: string; image: string | null; url: string | null };
type Answer = { hits: VisualHit[]; looked: number; branch: string; more: boolean };
type Trouble = { title: string; help: string; again: boolean };
type Filters = { category: string; brand: string; branch: string; sizeSystem: string; size: string; colour: string; min: string; max: string; inStock: boolean };
const NO_FILTERS: Filters = { category: "", brand: "", branch: "", sizeSystem: "", size: "", colour: "", min: "", max: "", inStock: false };
const MIDDLE: Crop = { x: 0.2, y: 0.2, w: 0.6, h: 0.6 };
const MB = Math.round(VISION.bytes / 1e6);

export function VisualSearch({ slug, choices, like, canBill }: { slug: string; choices: SearchChoices; like: LikeProduct | null; canBill: boolean }) {
  const [photo, setPhoto] = useState<{ blob: Blob; src: string } | null>(null);
  const [product, setProduct] = useState(like);
  const [crop, setCrop] = useState<Crop | null>(null);
  const [cropping, setCropping] = useState(false);
  const [camera, setCamera] = useState(false);
  const [over, setOver] = useState(false);
  const [step, setStep] = useState<"idle" | "loading" | "looking" | "searching">("idle");
  const [share, setShare] = useState(0);
  const [notes, setNotes] = useState<PhotoNote[]>([]);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [filters, setFilters] = useState(NO_FILTERS);
  const file = useRef<HTMLInputElement>(null);
  /** What the filters are applied to: the photo's numbers, or a product. */
  const eye = useRef<{ vector?: string; product?: string } | null>(null);
  const turn = useRef(0);
  const begun = useRef(false);
  const src = photo?.src;

  // The photo lives in this page only. Leaving it, or choosing another, lets it go.
  useEffect(() => () => void (src && URL.revokeObjectURL(src)), [src]);
  useEffect(() => () => stop(), []);

  const ask = async (f: Filters, mine: number) => {
    setStep("searching");
    const [min, max] = [rupeesToPaise(f.min), rupeesToPaise(f.max)];
    const body = {
      ...eye.current,
      category: f.category || undefined, brand: f.brand || undefined, branch: f.branch || undefined, sizeSystem: f.sizeSystem || undefined, size: f.size.trim() || undefined, colour: f.colour.trim() || undefined,
      minPaise: f.min.trim() && min !== null ? min : undefined, maxPaise: f.max.trim() && max !== null ? max : undefined, onlyInStock: f.inStock || undefined,
    };
    const res = await fetch(`/api/w/${encodeURIComponent(slug)}/visual/search`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (mine !== turn.current) return;
    const data = await res?.json().catch(() => null);
    if (mine !== turn.current) return;
    if (!res) throw { title: "No connection", help: "Picture search needs the internet to compare with your products. Check your connection and try again.", again: true } satisfies Trouble;
    if (!res.ok || !data) throw Object.assign({ title: "The search did not work", help: data?.message ?? "Try again.", again: true } satisfies Trouble, { code: data?.code });
    setAnswer(data);
    setStep("idle");
  };
  const see = async (picture: Blob | string, part: Crop | null, f: Filters, mine: number) => {
    setStep("loading");
    setShare(0);
    await load((s) => mine === turn.current && setShare(s));
    if (mine !== turn.current) return;
    setStep("looking");
    const seen = await look(picture, part ?? undefined);
    if (mine !== turn.current) return;
    setNotes(seen.notes);
    eye.current = { vector: toBase64(seen.vector) };
    await ask(f, mine);
  };
  /** Runs one search; a newer one makes it forget its result. */
  const run = async (work: (mine: number) => Promise<void>) => {
    const mine = ++turn.current;
    setTrouble(null);
    try {
      await work(mine);
    } catch (e) {
      if (mine !== turn.current) return;
      setStep("idle");
      setAnswer(null);
      setTrouble(e instanceof EyeError ? EYE_TEXT[e.reason] : "title" in (e as object) ? (e as Trouble) : { title: "The search did not work", help: "Try again.", again: true });
    }
  };

  const likeThis = (p: LikeProduct) =>
    run(async (mine) => {
      eye.current = { product: p.id };
      try {
        await ask(filters, mine);
      } catch (e) {
        if ((e as { code?: string }).code !== "unprepared" || !p.url) throw e;
        await see(p.url, null, filters, mine);
      }
    });
  const take = (blob: Blob) => {
    if (!blob.type.startsWith("image/")) return setTrouble(EYE_TEXT.picture);
    if (blob.size > MAX_PHOTO_BYTES) return setTrouble({ title: "The photo is too large", help: `Choose one of up to ${MAX_PHOTO_BYTES / 1024 / 1024} MB.`, again: false });
    setPhoto({ blob, src: URL.createObjectURL(blob) });
    setProduct(null);
    setCrop(null);
    setCropping(false);
    setNotes([]);
    setAnswer(null);
    void run((mine) => see(blob, null, filters, mine));
  };
  const cut = (c: Crop | null) => {
    setCrop(c);
    setCropping(false);
    if (photo) void run((mine) => see(photo.blob, c, filters, mine));
  };
  const narrow = (f: Filters) => {
    setFilters(f);
    if (eye.current) void run((mine) => ask(f, mine));
  };
  const clear = () => {
    turn.current++;
    eye.current = null;
    setPhoto(null);
    setProduct(null);
    setCrop(null);
    setCropping(false);
    setNotes([]);
    setAnswer(null);
    setTrouble(null);
    setStep("idle");
  };
  const again = () => {
    if (photo) void run((mine) => see(photo.blob, crop, filters, mine));
    else if (product) void likeThis(product);
  };
  useEffect(() => {
    if (begun.current || !like) return;
    begun.current = true;
    void likeThis(like);
  });

  const busy = step !== "idle";
  const shown = photo?.src ?? productImageUrl(product?.image, 900, "limit");
  const close = answer?.hits.some((h) => h.likeness !== "low");
  const filtered = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);

  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <section aria-label="Your picture" className="card p-5 lg:sticky lg:top-24">
        <input
          ref={file}
          type="file"
          accept="image/*"
          aria-label="Choose a photo"
          tabIndex={-1}
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) take(f);
          }}
        />
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            const f = e.dataTransfer.files[0];
            if (f) take(f);
          }}
        >
          {photo || product ? (
            <Preview src={shown} alt={photo ? "Your photo" : (product?.name ?? "")} crop={crop} cropping={cropping} onCrop={cut} />
          ) : (
            <div className={cn("flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed px-5 py-9 text-center", over ? "border-mint-500 bg-mint-50" : "border-line")}>
              <ImageUp className="size-8 text-forest-700" aria-hidden="true" />
              <p className="text-sm text-ink-soft">A photo of the shoe from the side works best, alone and in good light.</p>
            </div>
          )}
        </div>
        {product && !photo && <p className="mt-3 text-sm font-semibold text-ink">Products like {product.name}</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => setCamera(true)} className={photo || product ? secondarySmall : primarySmall}>
            <Camera className="size-4" aria-hidden="true" />
            {photo ? "New photo" : "Use camera"}
          </button>
          <button type="button" onClick={() => file.current?.click()} className={secondarySmall}>
            <ImageUp className="size-4" aria-hidden="true" />
            {photo || product ? "Choose another" : "Choose a photo"}
          </button>
          {photo && (
            <button type="button" aria-pressed={cropping} onClick={() => setCropping(!cropping)} className={cn(secondarySmall, cropping && "bg-mint-100")}>
              <CropIcon className="size-4" aria-hidden="true" />
              Choose a part
            </button>
          )}
          {(photo || product) && (
            <button type="button" onClick={clear} className={cn(smallButton, "text-ink-soft hover:bg-mint-50 hover:text-ink")}>
              <Trash2 className="size-4" aria-hidden="true" />
              Remove
            </button>
          )}
        </div>
        {cropping && (
          <div className="mt-3 rounded-xl bg-mint-50 px-3.5 py-3 text-sm text-ink-soft">
            <p>Several things in the photo? Drag a box around the one shoe.</p>
            <button type="button" onClick={() => cut(MIDDLE)} className={cn(secondarySmall, "mt-2")}>
              Use the middle
            </button>
          </div>
        )}
        {crop && !cropping && (
          <button type="button" onClick={() => cut(null)} className="mt-3 text-sm font-semibold text-forest-800 underline underline-offset-2">
            Use the whole photo
          </button>
        )}
        {notes.length > 0 && (
          <ul className="mt-3 grid gap-2">
            {notes.map((n) => (
              <li key={n} className="flex items-start gap-2 rounded-xl bg-warning-soft px-3.5 py-2.5 text-sm text-ink">
                <Info className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
                {PHOTO_NOTES[n]}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-xs text-muted">Your photo stays on this device and is gone when you leave this page. The first search on a device downloads {MB} MB; use Wi-Fi if you can.</p>
      </section>

      <div className="min-w-0">
        <FilterBar value={filters} choices={choices} onChange={narrow} />
        <div aria-live="polite" className="mt-4">
          {busy && (
            <div role="status" className="card flex flex-col items-center gap-3 px-6 py-14 text-center text-sm text-ink-soft">
              <LatticeLoader className="size-9 text-forest-700" />
              {step === "loading" ? (share > 0 ? `Downloading the picture model, ${Math.round(share * MB)} of ${MB} MB. Only the first time.` : "Getting ready…") : step === "looking" ? "Looking at the picture…" : "Comparing with your products…"}
              {step === "loading" && share > 0 && (
                <span className="block h-2 w-full max-w-72 overflow-hidden rounded-full bg-mint-100">
                  <span className="block h-full bg-forest-700" style={{ width: `${Math.round(share * 100)}%` }} />
                </span>
              )}
              {step === "loading" && (
                <button
                  type="button"
                  className={secondarySmall}
                  onClick={() => {
                    turn.current++;
                    stop();
                    setStep("idle");
                    setTrouble({ title: "Stopped", help: "Nothing was searched.", again: true });
                  }}
                >
                  Stop
                </button>
              )}
            </div>
          )}
          {!busy && trouble && (
            <State icon={<ImageOff className="size-6" />} title={trouble.title} help={trouble.help} alert>
              {trouble.again && (photo || product) && (
                <button type="button" onClick={again} className={secondarySmall}>
                  <RefreshCw className="size-4" aria-hidden="true" />
                  Try again
                </button>
              )}
            </State>
          )}
          {!busy && !trouble && !answer && <State icon={<ImageUp className="size-6" />} title="Find a shoe from its picture" help="Take a photo of a customer's shoe, or choose one. SoleSync shows the products of this shop that look most like it, with their sizes and stock." />}
          {!busy && answer && answer.hits.length === 0 && (
            <State icon={<SearchX className="size-6" />} title={filtered ? "Nothing alike with these filters" : "Nothing in this shop looks like it"} help={filtered ? "Remove a filter to see more." : "Try a sharper photo from the side, or search by name instead."}>
              {filtered && (
                <button type="button" onClick={() => narrow(NO_FILTERS)} className={secondarySmall}>
                  Remove filters
                </button>
              )}
            </State>
          )}
          {!busy && answer && answer.hits.length > 0 && (
            <>
              <p className="text-sm text-ink-soft">
                <strong className="font-semibold text-ink">
                  {answer.hits.length}
                  {answer.more ? " nearest" : ""} {answer.hits.length === 1 ? "product" : "products"}
                </strong>
                , the most alike first. Stock: {answer.branch}.
              </p>
              {!close && <p className="mt-2 rounded-xl bg-warning-soft px-4 py-2.5 text-sm text-ink">None of them looks close. They are only the nearest pictures, and most likely other shoes.</p>}
              <ul className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {answer.hits.map((h) => (
                  <Card key={h.id} slug={slug} h={h} canBill={canBill} />
                ))}
              </ul>
              <p className="mt-4 text-xs text-muted">Alike means that the pictures look alike. It does not say that it is the same model, brand, size or material, or that a shoe is genuine. Check the article number and the shoe itself.</p>
            </>
          )}
        </div>
      </div>
      <PhotoCamera
        open={camera}
        onClose={() => setCamera(false)}
        onPhoto={(b) => {
          setCamera(false);
          take(b);
        }}
      />
    </div>
  );
}

function State({ icon, title, help, alert, children }: { icon: ReactNode; title: string; help: string; alert?: boolean; children?: ReactNode }) {
  return (
    <div role={alert ? "alert" : undefined} className="card flex flex-col items-center gap-2 px-6 py-12 text-center">
      <span aria-hidden="true" className="flex size-12 items-center justify-center rounded-full bg-mint-50 text-forest-700 ring-1 ring-line">
        {icon}
      </span>
      <h2 className="mt-1 font-bold text-ink">{title}</h2>
      <p className="max-w-md text-sm text-muted">{help}</p>
      {children && <div className="mt-2">{children}</div>}
    </div>
  );
}

function Preview({ src, alt, crop, cropping, onCrop }: { src: string | null; alt: string; crop: Crop | null; cropping: boolean; onCrop: (c: Crop) => void }) {
  const [box, setBox] = useState<Crop | null>(null);
  const from = useRef<{ x: number; y: number } | null>(null);
  const at = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const drawn = box ?? (cropping ? null : crop);
  if (!src)
    return (
      <div className="flex h-48 items-center justify-center rounded-2xl bg-mint-50 text-muted ring-1 ring-line">
        <ImageOff className="size-8" aria-hidden="true" />
      </div>
    );
  return (
    <div className="flex justify-center rounded-2xl bg-mint-50 p-2 ring-1 ring-line">
      <div
        data-testid="preview"
        className={cn("relative overflow-hidden rounded-xl", cropping && "cursor-crosshair touch-none")}
        onPointerDown={(e) => {
          if (!cropping) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          from.current = at(e);
          setBox(null);
        }}
        onPointerMove={(e) => {
          if (!from.current) return;
          const [a, b] = [from.current, at(e)];
          setBox({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
        }}
        onPointerUp={() => {
          from.current = null;
          setBox(null);
          if (box && box.w > 0.08 && box.h > 0.08) onCrop(box);
        }}
        onPointerCancel={() => {
          from.current = null;
          setBox(null);
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a photo in memory, which the image service cannot see */}
        <img src={src} alt={alt} draggable={false} className="block max-h-72 max-w-full select-none" />
        {drawn && <span aria-hidden="true" className="pointer-events-none absolute rounded-md shadow-[0_0_0_100vmax_rgb(7_35_25/0.5)] ring-2 ring-mint-400" style={{ left: `${drawn.x * 100}%`, top: `${drawn.y * 100}%`, width: `${drawn.w * 100}%`, height: `${drawn.h * 100}%` }} />}
      </div>
    </div>
  );
}

function FilterBar({ value: f, choices, onChange }: { value: Filters; choices: SearchChoices; onChange: (f: Filters) => void }) {
  // Typed filters wait for Enter or for leaving the field.
  const [typed, setTyped] = useState({ size: f.size, colour: f.colour, min: f.min, max: f.max });
  const [given, setGiven] = useState(f);
  if (given !== f) {
    setGiven(f);
    setTyped({ size: f.size, colour: f.colour, min: f.min, max: f.max });
  }
  const use = () => {
    if (typed.size !== f.size || typed.colour !== f.colour || typed.min !== f.min || typed.max !== f.max) onChange({ ...f, ...typed });
  };
  const select = (name: "category" | "brand" | "branch" | "sizeSystem", label: string, all: string, options: readonly Option[]) =>
    options.length > 1 && (
      <select aria-label={label} value={f[name]} onChange={(e) => onChange({ ...f, ...typed, [name]: e.target.value })} className={cn(inputClass, "h-10 w-auto! max-w-full grow pe-8 sm:grow-0")}>
        <option value="">{all}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  const text = (name: "size" | "colour" | "min" | "max", label: string, width: string) => (
    <input value={typed[name]} onChange={(e) => setTyped({ ...typed, [name]: e.target.value })} onBlur={use} aria-label={label} placeholder={label} inputMode={name === "min" || name === "max" ? "decimal" : undefined} maxLength={20} className={cn(inputClass, "h-10 grow sm:grow-0", width)} />
  );
  return (
    <form
      aria-label="Filters"
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        use();
      }}
    >
      {select("category", "Category", "All categories", choices.categories)}
      {select("brand", "Brand", "All brands", choices.brands)}
      {select("branch", "Branch", "All branches", choices.branches)}
      {select("sizeSystem", "Size system", "Any size system", SIZE_SYSTEMS)}
      {text("size", "Size", "w-20!")}
      {text("colour", "Colour", "w-28!")}
      {text("min", "Price from", "w-28!")}
      {text("max", "Price to", "w-28!")}
      <label className="inline-flex h-10 items-center gap-2 rounded-xl bg-white px-3.5 text-sm text-ink ring-1 ring-line">
        <input type="checkbox" checked={f.inStock} onChange={(e) => onChange({ ...f, ...typed, inStock: e.target.checked })} className="size-4 accent-forest-800" />
        In stock
      </label>
      <button type="submit" className="sr-only">
        Apply filters
      </button>
    </form>
  );
}

function Alike({ level }: { level: Likeness }) {
  const { label, bars } = LIKENESS[level];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-forest-800">
      <span aria-hidden="true" className="flex items-end gap-0.5">
        {[1, 2, 3].map((n) => (
          <span key={n} className={cn("w-1 rounded-full", n <= bars ? "bg-forest-700" : "bg-line")} style={{ height: 4 + n * 3 }} />
        ))}
      </span>
      {label}
    </span>
  );
}

function Card({ slug, h, canBill }: { slug: string; h: VisualHit; canBill: boolean }) {
  const src = productImageUrl(h.image, 320);
  const sizes = h.sizes.filter((s) => s.available > 0);
  return (
    <li className="card flex min-w-0 flex-col overflow-hidden p-0">
      <div className="relative aspect-4/3 bg-mint-50">{src ? <Image src={src} alt="" fill unoptimized className="object-contain" sizes="20rem" /> : <ImageOff className="absolute inset-0 m-auto size-8 text-muted" aria-hidden="true" />}</div>
      <div className="flex grow flex-col gap-2 p-4">
        <Alike level={h.likeness} />
        <div>
          <h3 className="font-bold text-ink">
            <Link href={`/w/${slug}/products/${h.id}`} className="underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-mint-500">
              {h.name}
            </Link>
          </h3>
          <p className="text-xs break-words text-muted">{[`Article ${h.article}`, h.sku && `SKU ${h.sku}`, h.brand, h.category].filter(Boolean).join(", ")}</p>
        </div>
        <p className="font-bold text-ink tabular-nums">
          {formatPaise(h.fromPaise)}
          {h.toPaise > h.fromPaise && ` to ${formatPaise(h.toPaise)}`}
          {h.mrpPaise > h.toPaise && <span className="ms-2 text-sm font-normal text-muted">MRP {formatPaise(h.mrpPaise)}</span>}
        </p>
        {h.colours.length > 0 && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-soft">
            {h.colours.map((c) => (
              <span key={c.name} className="inline-flex items-center gap-1.5">
                <Swatch hex={c.hex} />
                {c.name}
              </span>
            ))}
          </p>
        )}
        {h.available > 0 ? (
          <div className="text-sm text-ink-soft">
            <p>
              <span className="font-semibold text-ink">{h.sizeSystem === "free" ? "Free size" : sizeSystemLabel(h.sizeSystem)}</span> {h.sizeSystem !== "free" && sizes.map((s) => s.size).join(", ")}
            </p>
            <p>{h.branches.map((b) => `${b.name}: ${b.available}`).join(", ")}</p>
          </div>
        ) : (
          <p className="text-sm font-semibold text-critical">{h.held ? "Only pairs set aside for offline counters" : "Out of stock"}</p>
        )}
        <div className="mt-auto flex flex-wrap gap-2 pt-1">
          {canBill && h.available > 0 && (
            <Link href={`/w/${slug}/billing?q=${encodeURIComponent(h.article)}`} className={primarySmall}>
              <ReceiptText className="size-4" aria-hidden="true" />
              Bill it
            </Link>
          )}
          <Link href={`/w/${slug}/products/${h.id}`} className={secondarySmall}>
            Details
          </Link>
        </div>
      </div>
    </li>
  );
}
