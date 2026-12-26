"use client";

import { useEffect, useEffectEvent } from "react";
import { readSettings } from "./settings";

/**
 * USB and Bluetooth scanners in keyboard mode type a code very fast and
 * usually press Enter or Tab. This listens on the page for such a burst, so a
 * scan works wherever the cursor is, and leaves ordinary typing alone:
 *
 * - only characters that follow each other faster than a person types count;
 * - keys with Ctrl, Alt or Command, function keys and text being composed
 *   never do, so F2, F8 and F9 keep working;
 * - a burst that turns out to be a scan is taken back out of the field it
 *   landed in, and its Enter is swallowed, so it cannot submit a form or
 *   press the button that has the focus.
 */

const MIN_LENGTH = 4;

type Editable = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
type Handler = { fire: (code: string) => void; enabled: () => boolean };

/** The newest listener gets the scan: a dialog opened over a page takes over until it closes. */
const stack: Handler[] = [];
let burst: { text: string; last: number; field: Editable | null; before: string } | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;

const editable = (t: EventTarget | null): Editable | null => (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement ? t : null);
const isText = (f: Editable | null) => f instanceof HTMLTextAreaElement || (f instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit", "file", "range", "color"].includes(f.type));

/** Puts a field back to what it held before the scan typed into it, in a way React notices. */
function restore(field: Editable | null, value: string) {
  if (!field || !field.isConnected || field.value === value) return;
  const proto = field instanceof HTMLInputElement ? HTMLInputElement.prototype : field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLSelectElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
}

function finish(handler: Handler) {
  const b = burst;
  burst = null;
  clearTimeout(idle);
  if (!b) return;
  restore(b.field, b.before);
  const s = readSettings();
  let code = b.text;
  if (s.prefix && code.startsWith(s.prefix)) code = code.slice(s.prefix.length);
  if (s.suffix && code.endsWith(s.suffix)) code = code.slice(0, -s.suffix.length);
  if (code) handler.fire(code);
}

function onKeyDown(e: KeyboardEvent) {
  const handler = stack.findLast((h) => h.enabled());
  if (!handler) {
    burst = null;
    return;
  }
  const s = readSettings();
  const gap = s.slow ? 130 : 55;
  // When the key was pressed, not when this ran: a busy page handles keys late and in bunches.
  const now = e.timeStamp;
  if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing) {
    burst = null;
    return;
  }
  if (e.key === "Shift" || e.key === "CapsLock") return;
  if (e.key === "Enter" || e.key === "Tab") {
    const scan = burst && s.end === "enter-tab" && burst.text.length >= MIN_LENGTH && now - burst.last <= gap * 2;
    if (!scan) {
      burst = null;
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    finish(handler);
    return;
  }
  if (e.key.length !== 1 || e.repeat) {
    burst = null;
    return;
  }
  if (burst && now - burst.last <= gap) {
    burst.text += e.key;
    burst.last = now;
  } else {
    const field = editable(e.target);
    burst = { text: e.key, last: now, field, before: field?.value ?? "" };
  }
  // Outside a text field a space presses the focused button; inside a burst it is part of the code.
  if (burst.text.length > 1 && !isText(burst.field)) e.preventDefault();
  clearTimeout(idle);
  if (s.end === "none") idle = setTimeout(() => (burst && burst.text.length >= MIN_LENGTH + 2 ? finish(handler) : (burst = null)), gap * 2 + 40);
}

export function useKeyboardScanner(onCode: (code: string) => void, enabled = true) {
  const fire = useEffectEvent(onCode);
  const isEnabled = useEffectEvent(() => enabled);
  useEffect(() => {
    const handler: Handler = { fire: (c) => fire(c), enabled: () => isEnabled() };
    if (!stack.length) document.addEventListener("keydown", onKeyDown, true);
    stack.push(handler);
    return () => {
      stack.splice(stack.indexOf(handler), 1);
      if (!stack.length) document.removeEventListener("keydown", onKeyDown, true);
      burst = null;
      clearTimeout(idle);
    };
  }, []);
}
