"use client";

import { listenerName } from "@/lib/voice/browser";

/** Who turns the sound into words, in this browser. */
export function hearsIt() {
  const who = listenerName(navigator.userAgent);
  return who ? `While you speak, this browser sends the sound to ${who} to turn it into words.` : "While you speak, this browser may send the sound to its own speech service to turn it into words.";
}

/** Shown once on a device, before the microphone is ever opened. */
export function VoiceNotice({ onAgree, onType }: { onAgree: () => void; onType: () => void }) {
  return (
    <div className="mx-auto grid max-w-md gap-4 rounded-3xl bg-white/8 p-5 text-start ring-1 ring-white/15 sm:p-6">
      <h2 className="text-lg font-bold text-white">Before you speak</h2>
      <ul className="grid list-disc gap-2 ps-5 text-sm leading-relaxed text-mint-100 marker:text-mint-400">
        <li>The microphone opens only when you press the button, and closes when you finish, close voice or leave the page.</li>
        <li>{hearsIt()} SoleSync gets only the words and keeps no sound.</li>
        <li>An online voice sends the answer&apos;s words to the browser&apos;s maker to be spoken. You can turn reading aloud off.</li>
      </ul>
      <p lang="ta" className="text-sm leading-relaxed text-mint-100">
        பொத்தானை அழுத்தும்போது மட்டுமே மைக்ரோஃபோன் திறக்கும். உங்கள் குரலை SoleSync சேமிக்காது.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onAgree} className="inline-flex h-11 items-center rounded-full bg-mint-300 px-5 text-sm font-bold text-forest-950 hover:bg-mint-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
          Agree and speak
        </button>
        <button type="button" onClick={onType} className="inline-flex h-11 items-center rounded-full px-5 text-sm font-semibold text-white ring-1 ring-white/30 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white">
          Type instead
        </button>
      </div>
    </div>
  );
}
