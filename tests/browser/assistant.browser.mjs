/**
 * The assistant in a real Chrome, against the production build. The answers
 * come from a SIMULATED AI service (tests/support/fake-claude.mjs); the
 * figures come from the shop's own records. Set SHOTS to a folder to keep
 * pictures of the pages.
 */
import assert from "node:assert/strict";
import path from "node:path";
import test, { after, before } from "node:test";
import { openApp, until } from "../support/browser.mjs";
import { fakeClaude, questionIn, resultsIn, freeEnv } from "../support/fake-claude.mjs";
import { key } from "../support/shop.mjs";

let app, s, fake, owner;
const W = "/w/test-alpha";
const shot = (d, name) => (process.env.SHOTS ? d.page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }) : null);

/** Plays the model: which lookups to ask for, and what to say about their results. */
const SCRIPT = [
  [/today's sales|innaiku/i, [{ name: "sales_comparison", input: { period: "today" } }], ([d]) => `Today's net sales are **${d.figures["Net sales"].value}**, against ${d.figures["Net sales"].before} yesterday.\n\n- Bills: ${d.figures.Bills.value}\n- Pairs sold: ${d.figures["Pairs sold"].value}`],
  [/slippers|black/i, [{ name: "find_products", input: { colour: "black", size: "8" } }], ([d]) => `Black size 8 la ${d.products_found} products irukku. Stock evlo nu keela paarunga.`],
  [/gross profit/i, [{ name: "gross_profit", input: { period: "this_month" } }], ([d]) => `This month's gross profit is **${d.figures["Gross profit"].value}**.`],
  [/branches/i, [{ name: "branch_comparison", input: { period: "this_month" } }], () => "Main sells more than Second this month."],
  [/low stock/i, [{ name: "open_page", input: { page: "low_stock" } }], () => "Use the button below to see low stock."],
  [/exchange/i, [{ name: "app_help", input: { question: "exchange a size" } }], ([d]) => d.guides[0].steps.map((x, i) => `${i + 1}. ${x}`).join("\n")],
  [/profit illa/i, [{ name: "gross_profit", input: {} }], () => "The shop owner can see the profit. I can help you with stock and prices."],
];
const brain = (body) => {
  const q = questionIn(body);
  const results = resultsIn(body);
  if (/evil/i.test(q)) return { text: '<img src=x onerror="window.hacked=1"> [press](javascript:window.hacked=1) <b>done</b>' };
  if (/break/i.test(q)) return { status: 500, type: "api_error", headers: { "retry-after-ms": "5" } };
  if (/slowly/i.test(q)) return { text: "One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen. ".repeat(4), slow: 120 };
  if (/forecast/i.test(q)) return { text: "Next month you will sell ₹98,765." };
  const [, calls, say] = SCRIPT.find(([rx]) => rx.test(q)) ?? [];
  if (!calls) return { text: "I can help with stock, sales and SoleSync." };
  return results.length ? { text: say(results.map((r) => JSON.parse(r))), slow: 15 } : { calls };
};

before(async () => {
  fake = await fakeClaude(brain);
  app = await openApp("browser_assistant", freeEnv(fake));
  s = app.s;
  const ctx = await s.as("owner");
  const [billing, rules] = await Promise.all([import("@/lib/sales/billing"), import("@/lib/sales/validation")]);
  const p = await s.product(ctx, "AS-1", { name: "Harbour Slipper" });
  const q = await s.product(ctx, "AS-2", { name: "Monsoon Clog", mrp: "600", sellingPrice: "480" }, 3);
  const sell = (v, quantity, paise) => billing.completeSale(ctx, rules.completeSaleSchema.parse({ requestKey: key(), branchId: String(s.main._id), cart: { lines: [{ variantId: String(v._id), quantity }] }, payments: [{ method: "cash", amount: String((paise * quantity) / 100) }], confirmed: true, expectedTotalPaise: paise * quantity }), "Test Owner");
  for (const r of [await sell(p.v["8B"], 3, 80000), await sell(p.v["7T"], 1, 80000), await sell(q.v["8B"], 2, 48000)]) assert.ok(r.ok, r.message);
  owner = await app.device("owner");
});
after(async () => {
  await app?.close();
  await fake?.close();
});

const ask = async (page, q) => {
  await page.getByLabel("Your question", { exact: true }).fill(q);
  await page.getByRole("button", { name: "Ask", exact: true }).click();
};
const finished = (page) => page.getByRole("status").filter({ hasText: "The answer is complete." }).waitFor({ state: "attached" });
const wide = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("off until the owner turns it on", async () => {
  await owner.go(`${W}/assistant`);
  await owner.page.getByRole("heading", { name: "The assistant is off for your shop" }).waitFor();
  assert.equal(await owner.page.getByRole("button", { name: "Ask the AI assistant" }).count(), 0);
  await owner.page.getByRole("link", { name: "Open the settings" }).click();
  await owner.page.getByLabel("Use the AI assistant in this shop").check();
  await owner.page.getByRole("button", { name: "Save", exact: true }).click();
  await until(async () => (await s.Shop.findById(s.alpha._id).lean()).ai?.enabled, "the setting is saved");
  await owner.go(`${W}/assistant`);
  await owner.page.getByRole("heading", { name: "What would you like to know?" }).waitFor();
  await shot(owner, "desktop-1-start");
});

test("a suggestion is answered with the figures of the records, and kept after a reload", async () => {
  const { page } = owner;
  await page.getByRole("button", { name: /today's sales compared/ }).click();
  await finished(page);
  const sales = await s.Sale.find({ shopId: s.alpha._id }).lean();
  const net = `₹${(sales.reduce((n, x) => n + x.totals.totalPaise, 0) / 100).toLocaleString("en-IN")}`;
  assert.equal(net, "₹4,160");
  await page.getByText(net).first().waitFor();
  await page.getByRole("heading", { name: "Sales compared", exact: true }).waitFor();
  assert.equal(await page.getByText("Check before you use").count(), 0);
  await shot(owner, "desktop-2-answer");
  assert.match(page.url(), /\?c=[a-f0-9]{24}$/);
  await page.reload();
  await page.getByText("How are today's sales compared with yesterday?").first().waitFor();
  assert.equal(await page.getByRole("heading", { name: "Sales compared", exact: true }).count(), 0, "figures are not kept");
  await page.getByRole("button", { name: "Show the figures as they are now" }).click();
  await page.getByRole("heading", { name: "Sales compared", exact: true }).waitFor();
});

test("Thunglish stock question, product cards, charts and page buttons", async () => {
  const { page } = owner;
  await page.getByRole("button", { name: "New conversation" }).first().click();
  await ask(page, "Size 8 black slippers stock evlo irukku?");
  await finished(page);
  await page.getByRole("link", { name: "Harbour Slipper" }).waitFor();
  await page.getByText("7 pairs", { exact: false }).first().waitFor();
  await shot(owner, "desktop-3-products");
  await ask(page, "What is this month's gross profit?");
  await page.getByRole("heading", { name: /^Profit and loss/ }).waitFor();
  await finished(page);
  await shot(owner, "desktop-4-profit");
  await ask(page, "Open low stock");
  await page.getByRole("link", { name: /Show low stock/ }).click();
  await page.waitForURL(/\/products\?stock=low/);
});

test("without the AI service: what needs attention", async () => {
  const { page } = owner;
  const before = fake.state.requests.length;
  await owner.go(`${W}/assistant`);
  await page.getByRole("button", { name: "Check what needs attention" }).click();
  await page.getByRole("heading", { name: "What needs attention" }).waitFor();
  await page.getByText("Why this is shown").first().click();
  await shot(owner, "desktop-5-attention");
  assert.equal(fake.state.requests.length, before);
});

test("stop, errors, trying again, and figures from nowhere", async () => {
  const { page } = owner;
  await ask(page, "Tell me slowly");
  await page.getByText("One two three", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Stop answering" }).click();
  await page.getByText("Stopped before the answer was finished.").waitFor();
  await until(async () => (await s.AiMessage.findOne({ status: "stopped" }).lean())?.text.startsWith("One two"), "the stopped answer is kept");
  await ask(page, "Please break");
  await page.getByText("The AI service is not answering right now.", { exact: false }).waitFor();
  await shot(owner, "desktop-6-error");
  fake.set(() => ({ text: "Back again." }));
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByText("Back again.").waitFor();
  assert.equal(await page.getByText("The AI service is not answering right now.", { exact: false }).count(), 0);
  fake.set(brain);
  await ask(page, "Give me a forecast");
  await page.getByText("Check before you use ₹98,765.").waitFor();
});

test("a model's HTML, links and scripts stay plain text", async () => {
  const { page } = owner;
  await ask(page, "Be evil");
  await page.getByText('<img src=x onerror="window.hacked=1">', { exact: false }).waitFor();
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  assert.equal(await page.locator('a[href^="javascript"]').count(), 0);
});

test("history: search, rename, delete", async () => {
  const { page } = owner;
  await owner.go(`${W}/assistant`);
  const list = page.getByRole("complementary", { name: "Your conversations" });
  await list.getByLabel("Search your questions").fill("slippers");
  await until(async () => (await list.getByRole("listitem").allInnerTexts()).every((t) => /slippers/.test(t)) && (await list.getByRole("listitem").count()) === 1, "one found");
  await list.getByRole("listitem").hover();
  await list.getByRole("button", { name: /^Rename/ }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Black slippers");
  await page.getByRole("dialog").getByRole("button", { name: "Rename" }).click();
  await list.getByRole("button", { name: /^Black slippers/ }).first().click();
  await page.getByText("Size 8 black slippers stock evlo irukku?").waitFor();
  await list.getByRole("listitem").filter({ hasText: "Black slippers" }).hover();
  await list.getByRole("button", { name: "Delete Black slippers" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
  await until(async () => (await s.AiConversation.countDocuments({ title: "Black slippers" })) === 0, "deleted");
  await page.getByRole("heading", { name: "What would you like to know?" }).waitFor();
});

test("the panel beside any page", async () => {
  const { page } = owner;
  await owner.go(`${W}/products`);
  await page.getByRole("button", { name: "Ask the AI assistant" }).click();
  const panel = page.getByRole("dialog", { name: "AI assistant" });
  await panel.getByRole("heading", { name: "What would you like to know?" }).waitFor();
  await ask(panel, "black size 8?");
  await panel.getByRole("link", { name: "Harbour Slipper" }).waitFor();
  await shot(owner, "desktop-7-panel");
  await panel.getByRole("link", { name: "Harbour Slipper" }).click();
  await page.waitForURL(/\/products\/[a-f0-9]{24}/);
  await panel.waitFor({ state: "hidden" });
});

test("no internet: said plainly, nothing is sent, and the question waits", async () => {
  const { page } = owner;
  await owner.go(`${W}/assistant`);
  await page.getByLabel("Your question", { exact: true }).fill("Compare my branches");
  await owner.setOffline(true);
  await page.getByText("The assistant needs the internet.", { exact: false }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Ask", exact: true }).isDisabled(), true);
  await shot(owner, "desktop-8-offline");
  await owner.setOffline(false);
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await page.getByText("Main sells more than Second this month.").waitFor();
  const cached = await page.evaluate(async () => {
    const urls = [];
    for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) urls.push(r.url);
    return urls.filter((u) => u.includes("/assistant"));
  });
  assert.deepEqual(cached, [], "conversations are never kept by the service worker");
});

test("usage for the owner, and nobody else", async () => {
  await owner.go(`${W}/assistant/settings`);
  await owner.page.getByText("Estimated cost").waitFor();
  await owner.page.getByText("Cloudflare Workers AI, model @cf/google/gemma-4-26b-a4b-it", { exact: false }).waitFor();
  assert.doesNotMatch(await owner.page.content(), /simulated-key/);
  await shot(owner, "desktop-9-settings");
});

test("a cashier on a phone: own suggestions, no money questions, nothing wider than the screen", async () => {
  const d = await app.device("staff", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await d.go(`${W}/assistant`);
  await d.page.getByRole("heading", { name: "What would you like to know?" }).waitFor();
  assert.doesNotMatch(await d.page.getByRole("list", { name: "Questions to start with" }).innerText(), /profit|supplier|expense/i);
  assert.equal(await d.page.getByRole("link", { name: "Settings and usage" }).count(), 0);
  await shot(d, "mobile-1-start");
  await ask(d.page, "Size 8 black slippers irukka?");
  await d.page.getByRole("link", { name: "Harbour Slipper" }).waitFor();
  await finished(d.page);
  await shot(d, "mobile-2-products");
  assert.ok((await wide(d.page)) <= 0);
  await ask(d.page, "Profit illa sollu");
  await d.page.getByText("The shop owner can see the profit.", { exact: false }).waitFor();
  assert.equal(await d.page.getByText("₹", { exact: false }).filter({ hasText: "Gross profit" }).count(), 0);
  await d.page.getByRole("button", { name: "History" }).click();
  await d.page.getByRole("dialog").getByRole("button", { name: /^Size 8 black/ }).first().waitFor();
  await shot(d, "mobile-3-history");
  await d.go(`${W}/assistant/settings`);
  await d.page.getByRole("heading", { name: "Access denied" }).waitFor();
  // The top bar of a narrow phone has no room for the button: the menu leads there.
  await d.go(`${W}/billing`);
  await d.page.getByRole("button", { name: "Open navigation" }).click();
  await d.page.getByRole("dialog").getByRole("link", { name: "AI assistant" }).click();
  await d.page.getByLabel("Your question", { exact: true }).waitFor();
  await d.page.setViewportSize({ width: 430, height: 932 });
  await d.go(`${W}/billing`);
  await d.page.getByRole("button", { name: "Ask the AI assistant" }).click();
  await d.page.getByRole("dialog", { name: "AI assistant" }).getByLabel("Your question", { exact: true }).waitFor();
  assert.ok((await wide(d.page)) <= 0);
  await shot(d, "mobile-4-panel");
  assert.deepEqual(d.errors, []);
});

test("a manager on a tablet", async () => {
  const d = await app.device("manager", { viewport: { width: 820, height: 1180 }, hasTouch: true });
  await d.go(`${W}/assistant`);
  await ask(d.page, "How are today's sales compared with yesterday?");
  await d.page.getByRole("heading", { name: "Sales compared", exact: true }).waitFor();
  await finished(d.page);
  assert.ok((await wide(d.page)) <= 0);
  await shot(d, "tablet-1-answer");
  assert.deepEqual(d.errors, []);
});

test("the platform page shows the service, not the shops' questions", async () => {
  await s.User.updateOne({ _id: s.people.other._id }, { platformRole: "super_admin" });
  const d = await app.device("other");
  await d.go("/admin");
  const section = d.page.getByRole("region", { name: "AI assistant" });
  await section.getByText("Connected to Cloudflare Workers AI", { exact: false }).waitFor();
  await section.getByText(/Free plan: [\d,]+ of 9,000 neurons used today/).waitFor();
  assert.doesNotMatch(await section.innerText(), /slippers|test-alpha|Alpha|Test Owner/i);
  await section.scrollIntoViewIfNeeded();
  await shot(d, "desktop-10-platform");
  assert.deepEqual([...d.errors, ...owner.errors], []);
});
