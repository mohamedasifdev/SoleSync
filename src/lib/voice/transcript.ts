import { MAX_QUESTION } from "@/lib/ai/types";

/** What was heard, made ready to be a question. Nothing in it is a permission: it is treated like typed text. Pure. */

export const tidy = (heard: string) => heard.normalize("NFC").replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, MAX_QUESTION);

const words = (s: string) => tidy(s).toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

/** Too little to be a question: a cough, "um", one letter. Such words never cost a request to the AI service. */
const NOISE = new Set(["um", "umm", "uh", "hmm", "hm", "ah", "oh", "mm", "ம்", "ஆ", "ஹ்ம்", "அ"]);
export const isQuestion = (heard: string) => {
  const w = words(heard).filter((x) => !NOISE.has(x));
  return w.join("").length >= 3;
};

/** The same words again within a few seconds: a repeated event of the browser, not a second question. */
export const SAME_WITHIN_MS = 4000;
export const isRepeat = (heard: string, last: { text: string; at: number } | null, now: number) => last !== null && now - last.at < SAME_WITHIN_MS && words(heard).join(" ") === words(last.text).join(" ");

/** Its own voice coming back through the microphone, just after it spoke. */
export const ECHO_WITHIN_MS = 6000;
export function isEcho(heard: string, spoken: { text: string; at: number } | null, now: number) {
  if (!spoken || now - spoken.at > ECHO_WITHIN_MS) return false;
  const h = words(heard);
  if (h.length < 4) return false;
  const said = new Set(words(spoken.text));
  return h.filter((w) => said.has(w)).length / h.length >= 0.75;
}

/** "Stop", said or typed while voice is open: ends the conversation instead of asking anything. */
export const isGoodbye = (heard: string) => /^(stop|cancel|close|bye|goodbye|thank you|thanks|that's all|போதும்|நிறுத்து|நன்றி|ஸ்டாப்|podhum|niruthu|nandri)( (solesync|now|போதும்))?$/iu.test(words(heard).join(" "));
