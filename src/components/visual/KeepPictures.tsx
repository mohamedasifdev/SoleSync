"use client";

import { useEffect } from "react";
import { isHere, stop } from "./eye";
import { prepareAll } from "./prepare";

/**
 * After a product is saved: prepares its new pictures for picture search, in
 * the background. Only where the owner has turned picture search on and this
 * browser already has the model, so nothing large is downloaded unasked.
 */
export function KeepPictures({ slug, productId }: { slug: string; productId: string }) {
  useEffect(() => {
    const end = new AbortController();
    void (async () => {
      if (!(await isHere()) || end.signal.aborted) return;
      // Whatever goes wrong here is seen, and can be repeated, on the picture search page.
      await prepareAll({ slug, product: productId, signal: end.signal }).catch(() => undefined);
      if (!end.signal.aborted) stop();
    })();
    return () => {
      end.abort();
      stop();
    };
  }, [slug, productId]);
  return null;
}
