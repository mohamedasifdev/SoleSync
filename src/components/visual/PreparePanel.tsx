"use client";

import { CheckCircle2, Images, RefreshCw, Square } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { picturesAction } from "@/app/actions/intelligence";
import { Dialog } from "@/components/inventory/kit";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { dangerSmall, primarySmall, secondarySmall } from "@/components/workspace/styles";
import { VISION, type VisualIndex } from "@/lib/visual/model";
import { EYE_TEXT, EyeError, isHere, stop } from "./eye";
import { prepareAll, retryFailed, SaveError } from "./prepare";

const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
const MB = Math.round(VISION.bytes / 1e6);

/** For the owner: agreeing to prepare the product pictures, doing it, and undoing it. */
export function PreparePanel({ slug, initial }: { slug: string; initial: VisualIndex }) {
  const router = useRouter();
  const [index, setIndex] = useState(initial);
  const [share, setShare] = useState<number | null>(null);
  const [each, setEach] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const work = useRef<AbortController | null>(null);
  const begun = useRef(false);

  const go = async () => {
    const end = new AbortController();
    work.current = end;
    setBusy(true);
    setError("");
    try {
      const last = await prepareAll({
        slug,
        signal: end.signal,
        onShare: (s) => setShare(s >= 0.999 ? null : s),
        onIndex: (b, done) => {
          setShare(null);
          setIndex({ ...b, ready: b.ready + done, pending: Math.max(0, b.pending - done) });
        },
        // The first pictures are slower than the rest; an average that forgets.
        onTime: (ms) => setEach((e) => (e ? e * 0.9 + ms * 0.1 : ms)),
      });
      setIndex(last);
    } catch (e) {
      if (!end.signal.aborted) setError(e instanceof EyeError ? `${EYE_TEXT[e.reason].title}. ${EYE_TEXT[e.reason].help}` : e instanceof SaveError ? e.message : "This did not work. Try again.");
    } finally {
      if (work.current === end) {
        work.current = null;
        setBusy(false);
        setShare(null);
        // The search opens as soon as some pictures are ready.
        router.refresh();
      }
    }
  };
  const cancel = () => {
    work.current?.abort();
    stop();
  };
  useEffect(() => {
    // New product pictures are added by themselves, but only a few, and never with a surprise download.
    if (!begun.current && initial.on && initial.pending > 0 && initial.pending <= 24) {
      begun.current = true;
      void isHere().then((here) => {
        if (here && !work.current) void go();
      });
    }
    return () => work.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per visit
  }, []);

  const approve = async () => {
    setBusy(true);
    const r = await picturesAction(slug, true).catch(() => null);
    if (r?.ok) return go();
    setBusy(false);
    setError(r?.message ?? EYE_TEXT.network.help);
  };
  const forget = async () => {
    setAsking(false);
    setBusy(true);
    const r = await picturesAction(slug, false).catch(() => null);
    setBusy(false);
    if (r?.ok) setIndex({ ...index, on: false, ready: 0, failed: 0, pending: index.total, updatedAt: null });
    else setError(r?.message ?? EYE_TEXT.network.help);
  };

  const { on, total, ready, failed, pending } = index;
  const left = each && pending ? Math.ceil((each * pending) / 60_000) : 0;
  return (
    <section aria-labelledby="prepare-title" className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 max-w-2xl">
          <h2 id="prepare-title" className="flex items-center gap-2 font-bold text-ink">
            <Images className="size-5 text-forest-700" aria-hidden="true" />
            {on ? "Your product pictures" : "Turn on picture search"}
          </h2>
          {!on ? (
            <div className="mt-1.5 grid gap-1.5 text-sm text-ink-soft">
              <p>
                {total ? `Your ${count(total, "product picture is", "product pictures are")} compared with a photo, so each has to be read once. ` : "Add pictures to your products first. "}
                This runs in your browser: about a second for each picture on a normal computer. Leave this page open; you can stop and go on later.
              </p>
              <p>
                It downloads a picture model of {MB} MB to this browser once, so use Wi-Fi. Pictures are not sent to any AI company, it costs nothing, and only your shop can search them. Each phone or computer that searches also downloads the model once.
              </p>
            </div>
          ) : (
            <p className="mt-1 text-sm text-ink-soft">
              {total === 0
                ? "No active product has a picture yet."
                : pending
                  ? `${ready.toLocaleString("en-IN")} of ${count(total, "picture", "pictures")} ready. ${count(pending, "picture is", "pictures are")} not searched yet.`
                  : `${count(ready, "picture", "pictures")} ready. New ones are added when you open their product or this page.`}
              {failed > 0 && ` ${count(failed, "picture", "pictures")} could not be read.`}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {busy ? (
            <button type="button" onClick={cancel} className={secondarySmall}>
              <Square className="size-4" aria-hidden="true" />
              Stop
            </button>
          ) : !on ? (
            <button type="button" disabled={!total} onClick={approve} className={primarySmall}>
              Prepare {count(total, "picture", "pictures")}
            </button>
          ) : (
            <>
              {pending > 0 && (
                <button type="button" onClick={go} className={primarySmall}>
                  {ready ? "Go on" : `Prepare ${count(pending, "picture", "pictures")}`}
                </button>
              )}
              {failed > 0 && (
                <button
                  type="button"
                  className={secondarySmall}
                  onClick={() => {
                    setBusy(true);
                    retryFailed(slug).then(go, () => {
                      setBusy(false);
                      setError(EYE_TEXT.network.help);
                    });
                  }}
                >
                  <RefreshCw className="size-4" aria-hidden="true" />
                  Try {failed} again
                </button>
              )}
              <button type="button" onClick={() => setAsking(true)} className={dangerSmall}>
                Turn off
              </button>
            </>
          )}
        </div>
      </div>
      {busy && (
        <div className="mt-4" role="status">
          <div className="flex items-center gap-2 text-sm text-ink-soft">
            <LatticeLoader className="size-4 text-forest-700" />
            {share !== null ? `Downloading the picture model, ${Math.round(share * MB)} of ${MB} MB` : `Reading pictures, ${ready.toLocaleString("en-IN")} of ${total.toLocaleString("en-IN")}${left > 1 ? `, about ${left} minutes left` : ""}`}
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-mint-100">
            <div className="h-full rounded-full bg-forest-700 transition-[width]" style={{ width: `${Math.round(100 * (share ?? (total ? ready / total : 0)))}%` }} />
          </div>
        </div>
      )}
      {!busy && on && !pending && ready > 0 && (
        <p className="mt-3 flex items-center gap-1.5 text-sm font-medium text-forest-800">
          <CheckCircle2 className="size-4" aria-hidden="true" />
          All set.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-critical-soft px-4 py-2.5 text-sm text-critical">
          {error}
        </p>
      )}
      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        title="Turn off picture search?"
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setAsking(false)} className={secondarySmall}>
              Keep it on
            </button>
            <button type="button" onClick={forget} className={dangerSmall}>
              Turn off
            </button>
          </>
        }
      >
        <p className="text-sm text-ink-soft">Nobody in the shop can search by picture then, and what was prepared is deleted. Your product pictures stay as they are. To turn it on again, they have to be read once more.</p>
      </Dialog>
    </section>
  );
}
