/**
 * Speaking with the assistant in a real Chrome, against the production build.
 * The microphone is Chrome's test tone and the recogniser, the voices and the
 * AI service are SIMULATED: this checks what SoleSync does with them, not how
 * well speech is understood. Set SHOTS to a folder to keep pictures.
 */
import assert from "node:assert/strict";
import path from "node:path";
import test, { after, before } from "node:test";
import { openApp, until } from "../support/browser.mjs";
import { fakeClaude, freeEnv, questionIn, resultsIn } from "../support/fake-claude.mjs";
import { key } from "../support/shop.mjs";

let app, s, fake, owner, staff;
const W = "/w/test-alpha";
const shot = (d, name) => (process.env.SHOTS ? d.page.screenshot({ path: path.join(process.env.SHOTS, `voice-${name}.png`) }) : null);
const TONE = ["--use-fake-device-for-media-stream"];

/** Runs in the page before the app: a recogniser and voices that the test drives through window.__v. */
function pretend({ tamil }) {
  const v = (window.__v = { live: 0, most: 0, lang: "", tracks: [], said: [], overlap: false, now: null, voice: null });
  class Recogniser {
    start(track) {
      if (v.live) throw new Error("two at once");
      v.live++;
      v.lang = this.lang;
      v.overlap ||= Boolean(v.voice);
      v.now = this;
      if (track) v.tracks.push(track);
      setTimeout(() => this.onstart?.(), 5);
    }
    end() {
      if (v.now !== this) return;
      v.now = null;
      v.live--;
      setTimeout(() => this.onend?.(), 5);
    }
    stop() { this.end(); }
    abort() { this.end(); }
  }
  window.SpeechRecognition = window.webkitSpeechRecognition = Recogniser;
  v.hear = (transcript, isFinal = true, confidence = 0.9) => v.now.onresult({ results: [Object.assign([{ transcript, confidence }], { isFinal })] });
  v.fail = (error) => { const n = v.now; n.onerror({ error }); n.end(); };
  const voices = [{ voiceURI: "en", name: "Test English", lang: "en-IN", localService: true }, ...(tamil ? [{ voiceURI: "ta", name: "Test Tamil", lang: "ta-IN", localService: false }] : [])];
  let queue = [];
  Object.defineProperty(window, "speechSynthesis", {
    value: {
      paused: false, get speaking() { return Boolean(v.voice); }, getVoices: () => voices, addEventListener() {}, removeEventListener() {}, resume() {},
      speak(u) {
        if (!u.text.trim()) return;
        v.overlap ||= v.live > 0;
        v.said.push({ text: u.text, lang: u.lang, rate: u.rate });
        queue.push(u);
        v.voice = queue[0];
        setTimeout(() => u.onstart?.(), 5);
      },
      cancel() { queue = []; v.voice = null; },
    },
  });
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  v.done = () => { const all = queue; queue = []; v.voice = null; all.at(-1)?.onend?.(); };
}

const brain = (body) => {
  const q = questionIn(body);
  const results = resultsIn(body);
  if (/slowly/i.test(q)) return { text: "One two three four five six seven eight nine ten. ".repeat(6), slow: 120 };
  if (/forecast/i.test(q)) return { text: "Next month you will sell ₹98,765." };
  if (/break/i.test(q)) return { status: 500, type: "api_error", headers: { "retry-after-ms": "5" } };
  if (/sales|விற்பனை|yesterday/i.test(q)) {
    if (!results.length) return { calls: [{ name: "sales_comparison", input: { period: /yesterday/i.test(q) ? "yesterday" : "today" } }] };
    // A role without reports gets a refusal in words instead of figures.
    if (!results[0].startsWith("{")) return { text: "இதை கடை உரிமையாளர் மட்டுமே பார்க்க முடியும்." };
    const f = JSON.parse(results[0]).figures?.["Net sales"];
    if (!f) return { text: "இதை கடை உரிமையாளர் மட்டுமே பார்க்க முடியும்." };
    return { text: /[஀-௿]/.test(q) ? `இன்றைய விற்பனை **${f.value}**. நேற்று ${f.before}.` : `Net sales are **${f.value}**, against ${f.before} before.`, slow: 10 };
  }
  return { text: "I can help with stock and sales." };
};

const device = async (who, { allow = true, tamil = true, ...more } = {}) => {
  const d = await app.device(who, { args: TONE, ...more });
  await d.ctx.addInitScript(pretend, { tamil });
  if (allow) await d.ctx.grantPermissions(["microphone"], { origin: app.base });
  return d;
};
const phase = (page, p) => page.locator(`section[data-phase="${p}"]`).waitFor();
const press = (page, name) => page.getByRole("button", { name, exact: true }).click();
const v = (page, f, ...a) => page.evaluate(f, ...a);
const micOff = (page) => until(() => v(page, () => __v.live === 0 && __v.tracks.every((t) => t.readyState === "ended")), "the microphone is closed");
const asked = () => fake.state.requests.length;
const wide = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

before(async () => {
  fake = await fakeClaude(brain);
  app = await openApp("browser_voice", freeEnv(fake));
  s = app.s;
  const ctx = await s.as("owner");
  const [billing, rules, save, { DEFAULT_AI }] = await Promise.all([import("@/lib/sales/billing"), import("@/lib/sales/validation"), import("@/lib/ai/save-settings"), import("@/lib/ai/settings")]);
  const p = await s.product(ctx, "VO-1", { name: "Harbour Slipper" });
  const r = await billing.completeSale(ctx, rules.completeSaleSchema.parse({ requestKey: key(), branchId: String(s.main._id), cart: { lines: [{ variantId: String(p.v["8B"]._id), quantity: 3 }] }, payments: [{ method: "cash", amount: "2400" }], confirmed: true, expectedTotalPaise: 240000 }), "Test Owner");
  assert.ok(r.ok, r.message);
  await save.saveAiSettings(ctx, { ...DEFAULT_AI, enabled: true });
  owner = await device("owner");
});
after(async () => {
  await app?.close();
  await fake?.close();
});

test("off until the owner opens it, and then on the dashboard and in the chat", async () => {
  const { page } = owner;
  await owner.go(`${W}/assistant?voice=1`);
  await page.getByRole("heading", { name: "What would you like to know?" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Voice", exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Speak instead" }).count(), 0);
  await owner.go(`${W}/assistant/settings`);
  await page.getByLabel("Let people speak with the assistant").check();
  await page.getByText("Who may speak with it, besides you").waitFor();
  await shot(owner, "0-owner-settings");
  await press(page, "Save");
  await until(async () => (await s.Shop.findById(s.alpha._id).lean()).ai?.voice, "the setting is saved");
  await owner.go(W);
  await page.getByRole("link", { name: "Ask by voice" }).click();
  await page.getByRole("heading", { name: "Before you speak" }).waitFor();
  assert.equal(await v(page, () => __v.live), 0, "opening voice mode opens no microphone");
  await page.getByText(/sends the sound to Google/).waitFor();
  await shot(owner, "1-notice");
});

test("a spoken question: listening with the real level, the words, thinking, the answer and the voice", async () => {
  const { page } = owner;
  await press(page, "Agree and speak");
  await phase(page, "listening");
  assert.equal(await v(page, () => __v.lang), "ta-IN");
  // Chrome's test microphone beeps once a second, so bars that follow it must move.
  const heights = () => page.getByTestId("mic-level").locator("span").evaluateAll((l) => l.map((x) => Number(/scaleY\(([\d.]+)/.exec(x.style.transform)?.[1] ?? 0)));
  await until(async () => Math.max(...(await heights())) > 0.3, "the level follows the microphone");
  await v(page, () => __v.hear("இன்றைய", false));
  await page.getByTestId("heard").getByText("இன்றைய").waitFor();
  await shot(owner, "2-listening");
  const before = asked();
  await v(page, () => __v.hear("இன்றைய விற்பனை எவ்வளவு"));
  await press(page, "Finish speaking");
  await phase(page, "review");
  assert.equal(asked(), before, "not asked before the words are shown");
  await micOff(page);
  await shot(owner, "3-review");
  await phase(page, "speaking");
  await page.getByText("₹2,400").first().waitFor();
  const said = await v(page, () => __v.said);
  assert.match(said.map((x) => x.text).join(" "), /இரண்டாயிரத்து நானூறு ரூபாய்/);
  assert.equal(said[0].lang, "ta-IN");
  await shot(owner, "4-speaking");
  await v(page, () => __v.done());
  await phase(page, "ready");
  assert.equal(await v(page, () => __v.overlap), false);
  assert.equal(await v(page, () => __v.live), 0, "it does not listen again by itself");
  await shot(owner, "5-answer");
});

test("replay, interrupt, mute and stop", async () => {
  const { page } = owner;
  const calls = asked();
  await press(page, "Say the answer again");
  await phase(page, "speaking");
  await press(page, "Stop the voice");
  await phase(page, "ready");
  assert.equal(await v(page, () => __v.voice), null);
  await press(page, "Say the answer again");
  await press(page, "Interrupt and speak");
  await phase(page, "listening");
  assert.equal(await v(page, () => __v.voice), null, "the voice stops before the microphone opens");
  await press(page, "Cancel");
  await micOff(page);
  assert.equal(asked(), calls, "none of this asks the AI service");
  await press(page, "Mute the voice");
  const said = await v(page, () => __v.said.length);
  await press(page, "Type a question");
  await page.getByLabel("Your question", { exact: true }).fill("Tell me slowly");
  await press(page, "Ask the typed question");
  await phase(page, "thinking");
  await shot(owner, "6-thinking");
  await press(page, "Stop answering");
  await phase(page, "ready");
  await page.getByText("Stopped before the answer was finished.").waitFor();
  assert.equal(await v(page, () => __v.said.length), said);
  await press(page, "Mute the voice");
});

test("words can be changed first, a follow-up carries on, and the written chat has it all", async () => {
  const { page } = owner;
  await page.getByLabel("I will speak in").first().selectOption("en-IN");
  await press(page, "Speak");
  await phase(page, "listening");
  assert.equal(await v(page, () => __v.lang), "en-IN");
  await v(page, () => __v.hear("Yes today"));
  await press(page, "Finish speaking");
  await phase(page, "review");
  await page.getByLabel("What I heard. You can change it.").fill("Yesterday?");
  const before = asked();
  await page.waitForTimeout(2600);
  assert.equal(asked(), before, "changed words wait");
  await press(page, "Ask");
  await phase(page, "speaking");
  const sent = JSON.stringify(fake.state.requests.at(-1));
  assert.ok(sent.includes("Yesterday?") && sent.includes("இன்றைய விற்பனை எவ்வளவு"), "the model sees the earlier question");
  await v(page, () => __v.done());
  await press(page, "Back to the written chat");
  await page.getByText("இன்றைய விற்பனை எவ்வளவு").first().waitFor();
  await page.getByText("Yesterday?", { exact: true }).first().waitFor();
  const url = page.url();
  assert.match(url, /\?c=[a-f0-9]{24}$/);
  // From the written chat, the microphone button listens at once.
  await press(page, "Speak instead");
  await phase(page, "listening");
  await press(page, "Back to the written chat");
  await micOff(page);
  assert.equal(page.url(), url, "still the same conversation");
});

test("a figure from nowhere is shown with a warning and not read out; a failure is told", async () => {
  const { page } = owner;
  await press(page, "Voice");
  await press(page, "Type a question");
  const say = async (q) => {
    await page.getByLabel("Your question", { exact: true }).fill(q);
    await press(page, "Ask the typed question");
  };
  await say("Give me a forecast");
  await phase(page, "speaking");
  await page.getByText(/Check before you use/).waitFor();
  assert.doesNotMatch(await v(page, () => __v.said.at(-1).text + __v.said.at(-2).text), /98|ninety/);
  await v(page, () => __v.done());
  await say("Please break");
  await phase(page, "error");
  await shot(owner, "7-error");
});

test("settings are kept on the device; hands-free listens again and rests when it is quiet", async () => {
  const { page } = owner;
  await press(page, "Voice settings");
  await page.getByLabel("Tamil voice").waitFor();
  await page.getByLabel(/^Speed/).fill("1.3");
  await page.getByLabel(/Keep the conversation going/).check();
  await shot(owner, "8-settings");
  await press(page, "Done");
  assert.equal(await v(page, () => JSON.parse(localStorage.getItem("solesync.voice")).rate), 1.3);
  await press(page, "Speak");
  await phase(page, "listening");
  await v(page, () => __v.hear("Today sales"));
  await press(page, "Finish speaking");
  await phase(page, "speaking");
  assert.equal(await v(page, () => __v.said.at(-1).rate), 1.3);
  await v(page, () => __v.done());
  await phase(page, "listening");
  await v(page, () => __v.fail("no-speech"));
  await page.waitForTimeout(700);
  await phase(page, "listening");
  await v(page, () => __v.fail("no-speech"));
  await page.getByText("I stopped listening because it was quiet. Tap to go on.").waitFor();
  await page.waitForTimeout(1000);
  assert.deepEqual(await v(page, () => [__v.live, __v.overlap]), [0, false]);
});

test("a spoken command opens an allowed page without the AI service, and anything else stays put", async () => {
  const { page } = owner;
  const before = asked();
  await press(page, "Speak");
  await phase(page, "listening");
  await v(page, () => __v.hear("Open expenses"));
  await press(page, "Finish speaking");
  await page.waitForURL(`**${W}/expenses`);
  assert.equal(asked(), before);
  await micOff(page);
});

test("the panel beside any page: closing it closes the microphone", async () => {
  const { page } = owner;
  await press(page, "Ask the AI assistant");
  const panel = page.getByRole("dialog", { name: "AI assistant" });
  await panel.getByRole("button", { name: "Voice", exact: true }).click();
  await panel.getByRole("button", { name: "Speak", exact: true }).click();
  await phase(page, "listening");
  await shot(owner, "9-panel");
  await page.keyboard.press("Escape");
  await micOff(page);
  await page.waitForTimeout(800);
  assert.equal(await v(page, () => __v.live), 0);
  // Behind another tab it does not go on either.
  await press(page, "Ask the AI assistant");
  await panel.getByRole("button", { name: "Voice", exact: true }).click();
  await panel.getByRole("button", { name: "Speak", exact: true }).click();
  await phase(page, "listening");
  await v(page, () => {
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await micOff(page);
  await v(page, () => delete document.hidden);
  await panel.getByRole("button", { name: "Close", exact: true }).click();
});

test("no internet: said plainly, the microphone closes and nothing is asked later", async () => {
  const { page } = owner;
  await owner.go(`${W}/assistant?voice=1`);
  await press(page, "Speak");
  await phase(page, "listening");
  await v(page, () => __v.hear("Today sales", false));
  const before = asked();
  await owner.setOffline(true);
  await phase(page, "offline");
  await micOff(page);
  await shot(owner, "10-offline");
  await owner.setOffline(false);
  await phase(page, "ready");
  await page.waitForTimeout(2600);
  assert.equal(asked(), before);
});

test("a cashier on a phone: whole screen, no Tamil voice, no money, nothing wider than the screen", async () => {
  staff = await device("staff", { tamil: false, viewport: { width: 390, height: 844 }, hasTouch: true });
  const { page } = staff;
  await staff.go(`${W}/assistant?voice=1`);
  await page.getByRole("heading", { name: "Before you speak" }).waitFor();
  await shot(staff, "11-phone-notice");
  await press(page, "Agree and speak");
  await phase(page, "listening");
  await shot(staff, "12-phone-listening");
  await v(page, () => __v.hear("இன்றைய விற்பனை எவ்வளவு"));
  await press(page, "Finish speaking");
  await page.getByText(/இந்தச் சாதனத்தில் தமிழ்க் குரல் இல்லை/).waitFor();
  assert.doesNotMatch(await page.locator("main").innerText(), /₹2,400/);
  assert.equal(await wide(page), 0);
  await shot(staff, "13-phone-answer");
  await press(page, "Speak");
  await phase(page, "listening");
  await v(page, () => __v.hear("Open expenses"));
  await press(page, "Finish speaking");
  await page.getByText("Your role cannot open expenses. Ask the owner if you need it.").waitFor();
  assert.match(page.url(), /assistant/);
  for (const b of await page.locator("section[data-phase] button:visible").all()) {
    const box = await b.boundingBox();
    if (await b.getAttribute("aria-label")) assert.ok(box.width >= 40 && box.height >= 40, await b.getAttribute("aria-label"));
  }
});

test("microphone refused: the reason, and typing still works", async () => {
  const d = await device("manager", { allow: false, reducedMotion: "reduce" });
  const { page } = d;
  await d.go(`${W}/assistant?voice=1`);
  await page.getByRole("heading", { name: "Before you speak" }).waitFor();
  await page.getByLabel("I will speak in").first().selectOption("en-IN");
  await press(page, "Agree and speak");
  await page.getByText(/not allowed to use the microphone/).waitFor();
  await phase(page, "error");
  await shot(d, "14-refused");
  await press(page, "Type a question");
  await page.getByLabel("Your question", { exact: true }).fill("Today sales");
  await press(page, "Ask the typed question");
  await phase(page, "speaking");
  assert.deepEqual(d.errors, []);
});

test("no page reported an error, and no sound was sent to SoleSync", async () => {
  assert.deepEqual([...owner.errors, ...staff.errors], []);
  assert.doesNotMatch(JSON.stringify(fake.state.requests), /audio|wav|webm/i);
});
