/**
 * Voice without a microphone: the order of its steps, what becomes of the
 * words that were heard, and how answers are said. The ears and the mouth are
 * SIMULATED, so nothing here says how well real speech is recognised.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { asksHow } from "@/lib/ai/language";
import { pageCommand } from "@/lib/ai/navigate";
import { PAGES } from "@/lib/ai/pages";
import { canMeasure, listenerName, pickVoice, problemOf } from "@/lib/voice/browser";
import { PHASES, PROBLEMS } from "@/lib/voice/messages";
import { numberInEnglish, numberInTamil } from "@/lib/voice/numbers";
import { DEFAULT_PREFS, prefsOf } from "@/lib/voice/prefs";
import { SEND_AFTER_MS, VoiceSession } from "@/lib/voice/session";
import { sentences, speechFor, toSpeech } from "@/lib/voice/speech";
import { isEcho, isGoodbye, isQuestion, isRepeat, tidy } from "@/lib/voice/transcript";

const en = (text) => toSpeech(text, { language: "en", romanized: false });

// --- How answers are said -----------------------------------------------------------------

test("numbers in words, in lakh and crore", () => {
  for (const [n, e, t] of [
    [0, "zero", "பூஜ்ஜியம்"], [21, "twenty-one", "இருபத்தி ஒன்று"], [100, "one hundred", "நூறு"], [4160, "four thousand one hundred sixty", "நான்காயிரத்து நூற்று அறுபது"],
    [12450, "twelve thousand four hundred fifty", "பன்னிரண்டாயிரத்து நானூற்று ஐம்பது"],
  ]) {
    assert.equal(numberInEnglish(n), e);
    assert.equal(numberInTamil(n), t);
  }
  assert.equal(numberInEnglish(1_23_45_678), "one crore twenty-three lakh forty-five thousand six hundred seventy-eight");
  assert.match(numberInTamil(2_50_000), /லட்ச/);
});

test("money, losses, paise, percentages and dates are said in full", () => {
  assert.equal(en("Net sales are **₹3,20,500.50**."), "Net sales are three lakh twenty thousand five hundred rupees and fifty paise.");
  assert.equal(en("₹1"), "one rupee");
  for (const loss of ["-₹1,250", "−₹1,250", "₹-1,250"]) assert.equal(en(`Loss: ${loss}.`), "Loss: minus one thousand two hundred fifty rupees.", loss);
  assert.equal(en("12.5% lower"), "twelve point five percent lower");
  assert.equal(en("2026-12-28"), "28 December 2026");
  assert.equal(en("From 1 Apr to 30 Apr 2026"), "From 1 April to 30 April 2026");
  assert.match(toSpeech("லாபம் -₹500."), /மைனஸ் ஐநூறு ரூபாய்/);
});

test("sizes, article numbers and small counts stay as they are; marks of the page are not said", () => {
  assert.equal(en("Size 8 UK, 5 pairs, AS-1."), "Size 8 UK, 5 pairs, AS-1.");
  assert.equal(en("- Bills: 12\n- Pairs: 5"), "Bills: 12. Pairs: 5");
  assert.equal(en("| Size | Pairs |\n|---|---|\n| 8 | 5 |"), "Size, Pairs. 8, 5");
});

test("Tamil in English letters is said in Tamil letters, and only aloud", () => {
  const text = "Innaiku sales ₹4,160. Black size 8 la 3 products irukku.";
  const m = { text, unmatched: [] };
  const s = speechFor(m, true);
  assert.equal(s.language, "ta");
  assert.match(s.pieces.join(" "), /இன்னைக்கு.*ரூபாய்.*size 8 ல.*இருக்கு/);
  assert.equal(m.text, text, "the written answer is untouched");
  assert.equal(speechFor(m, false).language, "en", "without a Tamil voice the letters are read as they stand");
});

test("a figure that no record holds is never read out, and long answers end early", () => {
  const s = speechFor({ text: "Next month you will sell ₹98,765.", unmatched: ["₹98,765"] }, true);
  assert.doesNotMatch(s.pieces.join(" "), /ninety|98/);
  assert.match(s.pieces.join(" "), /not in your records/);
  const long = speechFor({ text: "This is one sentence of the answer. ".repeat(60), unmatched: [] }, true);
  assert.ok(long.pieces.join(" ").length < 400);
  assert.equal(long.pieces.at(-1), "The rest is on the screen.");
  for (const p of sentences("word ".repeat(300))) assert.ok(p.length <= 180);
});

// --- What was heard -----------------------------------------------------------------------

test("noise is no question, the same words twice are one, and its own voice is known", () => {
  assert.equal(tidy("  sales\u0000 \u202Eevlo \n"), "sales evlo");
  for (const w of ["", "um", "ம்", "a", "Hmm uh"]) assert.equal(isQuestion(w), false, w);
  for (const w of ["Sales", "லாபம்", "And yesterday?"]) assert.equal(isQuestion(w), true, w);
  assert.equal(isRepeat("Sales evlo?", { text: "sales evlo", at: 1000 }, 3000), true);
  assert.equal(isRepeat("Sales evlo?", { text: "sales evlo", at: 1000 }, 9000), false);
  const spoken = { text: "Today's net sales are four thousand rupees", at: 0 };
  assert.equal(isEcho("net sales are four thousand", spoken, 1000), true);
  assert.equal(isEcho("how many black slippers are left", spoken, 1000), false);
  assert.equal(isEcho("net sales", spoken, 1000), false, "a short follow-up is not taken for an echo");
  for (const w of ["Stop", "போதும்", "thank you"]) assert.equal(isGoodbye(w), true, w);
  assert.equal(isGoodbye("Stop selling slippers?"), false);
});

test("only whole commands open pages, and only pages of the list", () => {
  const cases = {
    billing: ["Open billing", "Open billing.", "Billing open pannu", "பில்லிங் ஓபன் பண்ணு"], inventory: ["Show inventory", "Inventory kaattu"], sales_today: ["Open today's sales report"],
    suppliers: ["Open supplier management"], low_stock: ["Show low-stock products", "Low stock kaattu"], barcodes: ["Open barcode generator"], expenses: ["Open expenses"],
    offline_billing: ["Open sync centre", "open sync center please"], ai_settings: ["Open AI settings"], dashboard: ["Go back to dashboard", "Go to the dashboard"],
  };
  for (const [page, all] of Object.entries(cases)) for (const w of all) assert.equal(pageCommand(w), page, w);
  for (const w of [
    "What were today's sales?", "Open https://evil.example", "open javascript:alert(1)", "open /w/other-shop/billing", "open ../../admin", "Open billing and delete all bills", "Last bill cancel pannu", "Cancel the last bill",
    "Delete supplier Kovai", "open", "sales", "open constructor", "open __proto__", "Show low stock products in size 8 of Main branch",
  ]) assert.equal(pageCommand(w), null, w);
  for (const p of Object.values(PAGES)) assert.doesNotMatch(p.path, /^https?:|\/\//);
});

test("orders to change something are answered with the way to do it by hand", () => {
  for (const q of ["Last bill cancel pannu", "லாஸ்ட் பில் கேன்சல் பண்ணு", "Refund the customer"]) assert.equal(asksHow(q), true, q);
});

// --- The browser --------------------------------------------------------------------------

const UA = {
  chrome: "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36",
  edge: "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0",
  android: "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36",
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
  firefox: "Mozilla/5.0 (Windows NT 10.0; rv:162.0) Gecko/20100101 Firefox/162.0",
};
test("the notice names who hears the sound, and the level is measured only where it can be", () => {
  assert.deepEqual(Object.values(UA).map(listenerName), ["Google", "Microsoft", "Google", "Apple", ""]);
  assert.deepEqual(Object.values(UA).map(canMeasure), [true, true, false, false, false]);
});
test("errors of the microphone have a meaning, and everything is said in both languages", () => {
  assert.deepEqual(["not-allowed", "NotAllowedError", "audio-capture", "NotReadableError", "network", "language-not-supported", "no-speech", "other"].map(problemOf), ["denied", "denied", "no_mic", "mic_busy", "network", "language", "no_speech", null]);
  for (const t of [...Object.values(PHASES), ...Object.values(PROBLEMS)]) assert.ok(t.en && /[\u0B80-\u0BFF]/.test(t.ta) && !/[—–]/.test(t.en + t.ta));
});
test("voices: the chosen one, else one of India, else any, else none", () => {
  const v = (voiceURI, lang) => ({ voiceURI, lang, name: voiceURI });
  const all = [v("us", "en-US"), v("in", "en-IN"), v("sg", "ta-SG"), v("ta", "ta_IN"), v("hi", "hi-IN")];
  assert.equal(pickVoice(all, "en", "").voiceURI, "in");
  assert.equal(pickVoice(all, "en", "us").voiceURI, "us");
  assert.equal(pickVoice(all, "ta", "").voiceURI, "ta");
  assert.equal(pickVoice(all, "ta", "us").voiceURI, "ta", "a voice of another language is not used");
  assert.equal(pickVoice([v("hi", "hi-IN")], "ta", ""), null);
});
test("saved choices that make no sense fall back one by one", () => {
  assert.deepEqual(prefsOf("nonsense"), DEFAULT_PREFS);
  assert.deepEqual(prefsOf({ hearIn: "xx", rate: 99, handsFree: true }), { ...DEFAULT_PREFS, handsFree: true });
  assert.equal(DEFAULT_PREFS.agreed || DEFAULT_PREFS.handsFree, false);
});

// --- The conversation ---------------------------------------------------------------------

let live;
beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 }));
afterEach(() => {
  live?.close();
  mock.timers.reset();
});
/** A session with ears and a mouth that do what the test says. */
function open(prefs = {}, { tamil = true, ears = true, command = async () => false } = {}) {
  const log = { asked: [], said: [], stops: 0, open: 0, commands: [] };
  let ear, mouth;
  const p = { ...DEFAULT_PREFS, hearIn: "en-IN", ...prefs };
  const session = new VoiceSession({
    ears: {
      supported: () => ears,
      listen: (lang, on) => {
        assert.equal(log.open, 0, "never two microphones");
        assert.equal(log.speaking ?? false, false, "never listening while speaking");
        log.open++;
        log.lang = lang;
        ear = on;
        const close = () => (log.open = 0);
        return { finish: () => { log.finished = true; }, cancel: close };
      },
    },
    mouth: {
      supported: () => true, hasTamil: () => tamil, unlock: () => {},
      speak: (pieces, o, on) => {
        assert.equal(log.open, 0, "never speaking while listening");
        log.speaking = true;
        log.said.push({ text: pieces.join(" "), ...o });
        mouth = on;
      },
      stop: () => { log.speaking = false; },
    },
    prefs: () => p,
    ask: (q) => log.asked.push(q),
    stopAnswer: () => log.stops++,
    command: async (w) => { log.commands.push(w); return command(w); },
  });
  live = session;
  const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  return {
    session, log, prefs: p, flush,
    phase: () => session.snapshot().phase,
    problem: () => session.snapshot().problem,
    wait: async (ms) => { mock.timers.tick(ms); await flush(); },
    hear: (text, more = {}) => { ear.onOpen(true); ear.onWords(text, ""); log.open = 0; ear.onEnd({ text, confidence: 0.9, ...more }); },
    onEar: () => ear,
    voiceEnds: () => { log.speaking = false; mouth.onEnd(); },
    voiceFails: () => { log.speaking = false; mouth.onFail(); },
  };
}
const answer = (text = "Net sales are ₹4,160.", more = {}) => ({ id: "a", text, status: "answered", unmatched: [], ...more });
const asked = async (t, text = "What are today's sales?") => {
  t.session.listen();
  t.hear(text);
  await t.wait(SEND_AFTER_MS);
};

test("a turn goes from the press to the spoken answer, step by step", async () => {
  const t = open();
  assert.equal(t.phase(), "ready");
  t.session.listen();
  assert.equal(t.phase(), "permission");
  t.onEar().onOpen(true);
  assert.equal(t.phase(), "listening");
  t.onEar().onWords("What are today's", "");
  await t.wait(5000);
  assert.deepEqual(t.log.asked, [], "words that are still coming in are never asked");
  t.session.finish();
  assert.equal(t.phase(), "hearing");
  t.hear("What are today's sales?");
  assert.equal(t.phase(), "review");
  await t.wait(SEND_AFTER_MS - 1);
  assert.deepEqual(t.log.asked, []);
  await t.wait(1);
  assert.deepEqual(t.log.asked, ["What are today's sales?"]);
  assert.equal(t.phase(), "thinking");
  t.session.progress(true);
  assert.equal(t.phase(), "lookup");
  t.session.progress(false);
  assert.deepEqual(t.log.said, [], "nothing is said before the answer is whole");
  t.session.answered(answer());
  assert.equal(t.phase(), "speaking");
  assert.match(t.log.said[0].text, /four thousand one hundred sixty rupees/);
  t.voiceEnds();
  assert.equal(t.phase(), "ready");
  await t.wait(5000);
  assert.equal(t.log.open, 0, "it does not listen again by itself");
});

test("changed or unsure words wait for a press", async () => {
  const t = open();
  t.session.listen();
  t.hear("Kovil Leather balance");
  t.session.edit("Kovai Leather balance");
  await t.wait(60_000);
  assert.deepEqual(t.log.asked, []);
  t.session.send();
  await t.flush();
  assert.deepEqual(t.log.asked, ["Kovai Leather balance"]);
  const u = open();
  u.session.listen();
  u.hear("sorry eight stock", { confidence: 0.2 });
  await u.wait(60_000);
  assert.deepEqual(u.log.asked, []);
  const c = open({ check: true });
  c.session.listen();
  c.hear("Size eight stock");
  await c.wait(60_000);
  assert.deepEqual(c.log.asked, []);
  c.session.discard();
  assert.equal(c.phase(), "ready");
});

test("nothing is asked twice by accident", async () => {
  const t = open();
  t.session.listen();
  t.hear("Today sales");
  t.session.send();
  t.session.send();
  await t.wait(SEND_AFTER_MS * 2);
  void t.session.ask("Today sales");
  await t.flush();
  assert.deepEqual(t.log.asked, ["Today sales"]);
  t.session.answered(answer());
  t.session.answered(answer());
  assert.equal(t.log.said.length, 1);
});

test("a press interrupts the voice, and late ends of the old one change nothing", async () => {
  const t = open();
  await asked(t);
  t.session.answered(answer());
  const old = t.voiceEnds;
  t.session.listen();
  assert.equal(t.phase(), "permission");
  assert.equal(t.log.speaking, false);
  old();
  assert.equal(t.phase(), "permission");
  t.session.discard();
  t.session.replay();
  assert.equal(t.phase(), "speaking");
  t.session.hush();
  assert.equal(t.phase(), "interrupted");
  await t.wait(1000);
  assert.equal(t.phase(), "ready");
});

test("a press while it thinks stops that answer first", async () => {
  const t = open();
  await asked(t);
  t.session.listen();
  assert.equal(t.log.stops, 1);
  t.session.answered(answer());
  assert.equal(t.log.said.length, 0);
});

test("hands-free listens again after the voice, ignores its own echo, and rests when it is quiet", async () => {
  const t = open({ handsFree: true });
  await asked(t);
  t.session.answered(answer("Your net sales today are fine and rising."));
  await t.wait(10_000);
  assert.equal(t.log.open, 0, "not while it speaks");
  t.voiceEnds();
  assert.equal(t.log.open, 0, "not at once");
  await t.wait(500);
  assert.equal(t.log.open, 1);
  t.hear("net sales today are fine and rising");
  await t.wait(500);
  assert.equal(t.log.asked.length, 1, "its own voice is not a question");
  t.hear("", { problem: "no_speech" });
  await t.wait(60_000);
  assert.equal(t.log.open, 0);
  assert.equal(t.problem(), "resting");
});

test("goodbye ends the conversation without a question", async () => {
  const t = open({ handsFree: true });
  t.session.listen();
  t.hear("போதும்");
  await t.wait(60_000);
  assert.deepEqual([t.log.asked.length, t.log.open, t.phase()], [0, 0, "ready"]);
});

test("a command opens its page and never reaches the AI service", async () => {
  const t = open({}, { command: async (w) => /open/i.test(w) });
  await asked(t, "Open billing");
  assert.deepEqual([t.log.commands, t.log.asked], [["Open billing"], []]);
  const broken = open({}, { command: async () => { throw new Error("offline"); } });
  await asked(broken);
  assert.equal(broken.log.asked.length, 1);
});

test("leaving the page, closing and losing the connection shut the microphone", async () => {
  for (const [name, end, phase] of [["hidden", (x) => x.leave(), "ready"], ["closed", (x) => x.close(), null], ["offline", (x) => x.connection(false), "offline"]]) {
    const t = open({ handsFree: true });
    t.session.listen();
    t.onEar().onOpen(true);
    assert.equal(t.log.open, 1);
    end(t.session);
    assert.equal(t.log.open, 0, name);
    if (phase) assert.equal(t.phase(), phase, name);
    t.onEar().onEnd({ text: "late words here", confidence: 1 });
    await t.wait(60_000);
    assert.deepEqual([t.log.asked.length, t.log.open], [0, 0], `${name}: late words are dropped`);
  }
});

test("offline nothing is kept to be asked later", async () => {
  const t = open();
  t.session.listen();
  t.hear("Today sales");
  t.session.connection(false);
  await t.wait(10_000);
  t.session.listen();
  assert.deepEqual([t.phase(), t.log.open], ["offline", 0]);
  t.session.connection(true);
  await t.wait(10_000);
  assert.deepEqual([t.phase(), t.log.asked.length], ["ready", 0]);
});

test("each failure has its own state and none is final", async () => {
  for (const problem of ["denied", "no_mic", "mic_busy", "mic_lost", "network", "language"]) {
    const t = open();
    t.session.listen();
    t.log.open = 0;
    t.onEar().onEnd({ text: "", confidence: null, problem });
    assert.deepEqual([t.phase(), t.problem()], ["error", problem]);
    t.session.listen();
    assert.equal(t.phase(), "permission");
  }
  const none = open({}, { ears: false });
  none.session.listen();
  assert.equal(none.problem(), "unsupported");
  void none.session.ask("Typed instead");
  await none.flush();
  assert.deepEqual(none.log.asked, ["Typed instead"]);
  const quota = open();
  await asked(quota);
  quota.session.answered(answer("", { status: "failed", code: "free_limit" }));
  assert.equal(quota.phase(), "quota");
  const failed = open();
  await asked(failed);
  failed.session.answered(answer("", { status: "failed", code: "timeout" }));
  assert.equal(failed.problem(), "answer_failed");
});

test("mute, reading off, no Tamil voice and a broken voice leave the answer on the screen", async () => {
  const muted = open();
  muted.session.mute(true);
  await asked(muted);
  muted.session.answered(answer());
  assert.deepEqual([muted.log.said.length, muted.phase()], [0, "ready"]);
  const off = open({ aloud: false });
  await asked(off);
  off.session.answered(answer());
  assert.equal(off.log.said.length, 0);
  const no = open({}, { tamil: false });
  await asked(no);
  no.session.answered(answer("இன்றைய விற்பனை ₹4,160."));
  assert.deepEqual([no.log.said.length, no.problem()], [0, "no_voice"]);
  const bad = open();
  await asked(bad);
  bad.session.answered(answer());
  bad.voiceFails();
  assert.deepEqual([bad.phase(), bad.problem()], ["ready", "voice_failed"]);
});

test("after closing nothing is read out, and words wait while the page is hidden", async () => {
  const t = open();
  await asked(t);
  t.session.close();
  t.session.answered(answer());
  t.session.resume();
  t.session.answered(answer());
  assert.equal(t.log.said.length, 0);
  const h = open();
  h.session.listen();
  h.hear("Today sales");
  h.session.leave();
  await h.wait(60_000);
  assert.deepEqual([h.phase(), h.log.asked.length], ["review", 0]);
});
