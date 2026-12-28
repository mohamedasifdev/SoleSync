/**
 * The assistant against the hand-worked shop history (tests/support/april.mjs).
 * Its lookups are compared with figures worked out by hand and with the stored
 * records. The AI service is SIMULATED here (tests/support/fake-claude.mjs):
 * these tests show what SoleSync does with a model's requests and words, not
 * how well a real model understands people.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { at, billing, ctx, MAIN, ok, R, s, saleRules, SECOND, A, B } from "../support/april.mjs";
import { fakeClaude, freeEnv, questionIn, resultsIn } from "../support/fake-claude.mjs";
import { key } from "../support/shop.mjs";

const fake = await fakeClaude(() => ({ text: "Hello." }));
Object.assign(process.env, freeEnv(fake));
for (const k of ["AI_FREE_DAILY_NEURONS", "AI_MONTHLY_BUDGET_USD", "AI_DAILY_LIMIT", "AI_PRICE_INPUT", "AI_PRICE_OUTPUT"]) delete process.env[k];
const { runTool, toolSpecs, TOOLS, shorten } = await import("@/lib/ai/tools");
const { ask, figuresAgain, openAssistant } = await import("@/lib/ai/service");
const { saveAiSettings } = await import("@/lib/ai/save-settings");
const { DEFAULT_AI } = await import("@/lib/ai/settings");
const store = await import("@/lib/ai/store");
const usage = await import("@/lib/ai/usage");
const { findInsights } = await import("@/lib/ai/insights");
after(async () => {
  await fake.close();
  await s.close();
});

const APRIL = { from: "2026-04-01", to: "2026-04-30" };
const look = async (name, input = {}, who = ctx) => {
  const r = await runTool(who, name, input);
  assert.ok(r.ok, `${name}: ${r.content}`);
  return { ...r, data: JSON.parse(r.content), block: r.blocks[0] };
};
const value = (r, k) => r.block.metrics.find((m) => m.key === k)?.value;
const settings = { ...DEFAULT_AI, enabled: true };
await saveAiSettings(ctx, settings);

const talk = async (input, who = ctx, more = {}) => {
  const events = [];
  await ask({ requestId: key(), ...input }, { ctx: who, reauthorize: async () => who, signal: new AbortController().signal, emit: (e) => events.push(e), ...more });
  const of = (t) => events.filter((e) => e.type === t);
  return { events, text: of("text").map((e) => e.delta).join(""), blocks: of("block").map((e) => e.block), id: of("start")[0]?.conversationId, questionId: of("start")[0]?.questionId, done: of("done")[0], error: of("error")[0], tools: of("tool") };
};
/** Asks for these lookups first and then answers from their results. */
const lookThenSay = (calls, say) => (body) => {
  const results = resultsIn(body);
  return results.length ? { text: say(results.map((r) => JSON.parse(r))) } : { calls };
};

test("sales, profit, expenses and supplier figures equal the hand-worked ones", async () => {
  const o = await look("business_overview", APRIL);
  for (const [k, v] of Object.entries({ net: 4256, profit: 700, opex: 800, operating: -100, owed: 1166 })) assert.equal(value(o, k), R(v), k);
  assert.equal(o.data.figures["Net sales"].value, "₹4,256");
  assert.equal(o.data.figures["Estimated operating profit"].value, "−₹100 (a loss)");
  assert.match(o.data.must_mention.join(" "), /no recorded cost/, "missing costs are pointed out");
  const g = await look("gross_profit", APRIL);
  assert.deepEqual([value(g, "revenue"), value(g, "cogs"), value(g, "profit")], [R(3800), R(2200), R(700)]);
  const p = await look("operating_profit", APRIL);
  assert.match(JSON.stringify(p.data.must_mention), /estimate/);
  const e = await look("expense_summary", APRIL);
  assert.deepEqual(e.data.table.rows.map((r) => [r[0], r[2]]).filter((r) => r[1] !== "₹0"), [["Shop rent", "₹500"], ["Employee salary", "₹300"]]);
  const d = await look("supplier_dues", { supplier: "kovai" });
  assert.equal(d.data.table.rows[0][0], "#1", "the name is on the card only");
  assert.equal(d.block.table.rows[0].cells.name, "#1 Kovai Leather");
  assert.equal(d.block.table.rows[0].cells.balance, R(1166));
});

test("figures equal the stored records, added up without the reporting code", async () => {
  const range = { shopId: s.alpha._id, date: { $gte: APRIL.from, $lte: APRIL.to } };
  const [sales, returned, spent, stock] = await Promise.all([s.Sale.find(range).lean(), s.SalesReturn.find(range).lean(), s.Expense.find({ ...range, status: "approved", kind: "operating" }).lean(), s.Inventory.find({ shopId: s.alpha._id }).lean()]);
  const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
  assert.equal(value(await look("sales_summary", APRIL), "net"), sum(sales, (x) => x.totals.totalPaise) - sum(returned, (x) => x.totals.refundPaise));
  assert.equal(value(await look("expense_summary", APRIL), "operating"), sum(spent, (x) => x.amountPaise));
  assert.equal(value(await look("stock_summary"), "pairs"), sum(stock, (x) => x.quantity));
  const black7 = A.v["7B"];
  const found = await look("find_products", { text: "derby", colour: "black", size: "7" });
  assert.equal(found.data.products[0].free_pairs, sum(stock.filter((x) => String(x.variantId) === String(black7._id)), (x) => x.quantity));
  assert.equal(found.data.products[0].sizes[0].at, "Main: 15, Second: 1");
});

test("comparisons, branches, returns, payments and recorded GST", async () => {
  const c = await look("sales_comparison", { ...APRIL, versus_from: "2026-03-31", versus_to: "2026-03-31" });
  assert.deepEqual(c.data.figures["Net sales"], { value: "₹4,256", before: "₹1,120", difference: "₹3,136", change: "280% more" });
  const b = await look("branch_comparison", APRIL);
  assert.deepEqual(b.block.table.rows.map((r) => [r.cells.name, r.cells.net]), [["Main", R(3136)], ["Second", R(1120)]]);
  const one = await look("sales_summary", { ...APRIL, branch: "second" });
  assert.equal(value(one, "net"), R(1120));
  assert.equal(one.data.branch, "Second");
  const r = await look("return_analysis", { ...APRIL, split: "category" });
  assert.equal(value(r, "rate"), 42.86);
  assert.equal(r.block.table.rows.length, 1, "returns by category");
  const pay = await look("payment_methods", APRIL);
  assert.equal(value(pay, "received") ?? pay.block.metrics[0].value, R(7392));
  const gst = await look("gst_summary", APRIL);
  assert.match(JSON.stringify(gst.data), /₹456/);
  assert.match(JSON.stringify(gst.data.must_mention), /accountant/);
});

test("stock: unsold for 60 days, low sizes, and size systems kept apart", async () => {
  const idle = await look("dead_stock", { days: 60 });
  assert.deepEqual(idle.data.table.rows.map((r) => r[0]), ["Euro Loafer"]);
  const low = await look("low_stock");
  assert.deepEqual(low.block.table.rows.map((r) => [r.cells.name, r.cells.branch]), [["Alpha Derby", "Second"]]);
  assert.equal((await look("find_products", { size: "42" })).data.products[0].size_system, "EU");
  assert.equal((await look("find_products", { text: "slippers", max_price: 500 })).data.result, "No product matches.");
  assert.equal((await look("find_products", { text: "loafers", max_price: 560 })).data.products_found, 1, "a plural finds the singular");
  assert.equal((await look("product_details", { product: "AA1" })).data.free_pairs, 44);
  assert.equal((await look("product_details", { product: "sandal derby" })).data.result, 'No active product matches "sandal derby".');
});

test("pairs set aside for offline counters are never offered as free", async () => {
  const where = { shopId: s.alpha._id, branchId: MAIN, variantId: B.v["7B"]._id };
  const before = await s.Inventory.findOne(where).lean();
  await s.Inventory.updateOne(where, { offlineHolds: [{ d: s.main._id, n: 4, until: new Date(Date.now() + 864e5) }] });
  const r = await look("find_products", { text: "BB1", size: "7", colour: "black" });
  assert.equal(r.data.products[0].free_pairs, before.quantity - 4);
  assert.equal(r.data.products[0].set_aside_for_offline_counters, 4);
  assert.match(r.data.must_mention.join(" "), /not free to sell/);
  await s.Inventory.updateOne(where, { offlineHolds: [] });
});

test("offline bills are left out of sales and pointed out", async () => {
  const doc = { shopId: s.alpha._id, operationId: `op-${key()}`, reference: "OFF-MAIN-D01-000001", type: "sale", deviceId: s.main._id, branchId: s.main._id, userId: s.people.owner._id, cashierName: "Test Owner", payload: { lines: [], payments: [] }, contentHash: "x", totalPaise: R(1120), pairs: 1, soldAt: new Date("2026-04-20T10:00:00+05:30"), status: "review", reasons: ["stock"], message: "", remarks: [], history: [], submittedBy: s.people.owner._id };
  await s.OfflineOperation.collection.insertOne(doc);
  const r = await look("sales_summary", APRIL);
  assert.equal(value(r, "net"), R(4256));
  assert.match(r.data.must_mention.join(" "), /1 offline bill made in this period, worth ₹1,120, is waiting and not counted/);
  assert.doesNotMatch(JSON.stringify((await look("sales_summary", { from: "2026-03-01", to: "2026-03-31" })).data), /offline bill/);
  assert.equal((await look("offline_status")).data.figures["Bills waiting"], "1");
  await s.OfflineOperation.collection.deleteOne({ operationId: doc.operationId });
});

test("today and yesterday follow the shop's own clock", async () => {
  at("2026-05-02T00:20:00+05:30");
  const cart = { lines: [{ variantId: String(A.v["8T"]._id), quantity: 1 }] };
  ok(await billing.completeSale(ctx, saleRules.completeSaleSchema.parse({ requestKey: key(), branchId: SECOND === MAIN ? SECOND : MAIN, cart, payments: [{ method: "cash", amount: "1120" }], confirmed: true, expectedTotalPaise: R(1120) }), "Test Owner"));
  at("2026-05-02T10:00:00+05:30");
  assert.equal(value(await look("sales_summary", { period: "today" }), "net"), R(1120));
  assert.equal(value(await look("sales_summary", { period: "yesterday" }), "net"), 0);
  const c = await look("sales_comparison", { period: "today" });
  assert.deepEqual([c.data.period, c.data.compared_with], ["2 May 2026", "1 May 2026"]);
  const future = await runTool(ctx, "sales_summary", { from: "2026-06-01", to: "2026-06-30" });
  assert.ok(!future.ok && /future/.test(future.content));
});

test("an insight says what it rests on, and none is invented", async () => {
  const r = await findInsights(ctx);
  const overdue = r.items.find((i) => i.key === "overdue");
  assert.match(overdue.title, /₹1,166/);
  for (const i of r.items) for (const k of ["title", "data", "period", "why", "action", "limits", "href", "linkLabel"]) assert.ok(i[k], `${i.key}.${k}`);
  assert.equal((await findInsights(ctx, MAIN)).items.some((i) => i.key === "costs"), false);
});

test("a question is answered from a lookup, with a card, and kept", async () => {
  fake.set(lookThenSay([{ name: "sales_summary", input: APRIL }], ([d]) => `April net sales were **${d.figures["Net sales"].value}**, ${d.figures["Net sales"].change}.`));
  const r = await talk({ question: "How were sales in April?" });
  assert.equal(r.text, "April net sales were **₹4,256**, 280% more.");
  assert.deepEqual([r.done.status, r.done.unmatched, r.tools.map((t) => t.state)], ["answered", [], ["running", "done"]]);
  assert.equal(r.blocks[0].metrics.find((m) => m.key === "net").value, R(4256));
  const c = await store.readConversation(ctx, r.id);
  assert.equal(c.title, "How were sales in April?");
  assert.deepEqual(c.messages.map((m) => [m.role, m.figures]), [["user", false], ["assistant", true]]);
  const u = await s.AiUsage.findOne({ outcome: "answered" }).sort({ createdAt: -1, _id: -1 }).lean();
  // Two requests of 2,000 tokens in and 100 out, at 9,091 and 27,273 neurons a million, each rounded up. Nothing is charged.
  assert.deepEqual([u.requests, u.lookups, u.inputTokens, u.cachedTokens, u.outputTokens, u.costMicros, u.units], [2, 1, 4000, 0, 200, 0, 42]);
  // Reopened later, the card is read again from the records.
  const again = await figuresAgain(ctx, c.messages[1].id);
  assert.equal(again.blocks[0].metrics.find((m) => m.key === "net").value, R(4256));
});

test("a follow-up carries the conversation, and dates are fixed", async () => {
  fake.set(lookThenSay([{ name: "sales_summary", input: { period: "today" } }], ([d]) => `Innaiku net sales ${d.figures["Net sales"].value}.`));
  const one = await talk({ question: "Innaiku namma sales evlo?" });
  assert.match(one.text, /₹1,120/);
  fake.set(lookThenSay([{ name: "sales_summary", input: { period: "yesterday" } }], ([d]) => `Nethu ${d.figures["Net sales"].value}.`));
  const two = await talk({ conversationId: one.id, question: "What about yesterday?" });
  const sent = fake.state.requests[0].body.messages;
  assert.deepEqual(sent.map((m) => m.role), ["user", "assistant", "user"]);
  assert.equal(sent[0].content, "Innaiku namma sales evlo?");
  assert.equal(questionIn(fake.state.requests[0].body), "What about yesterday?");
  assert.match(sent[2].content, /Today at the shop: Saturday, 2026-05-02/);
  assert.match(sent[2].content, /sales_summary \{"from":"2026-05-02","to":"2026-05-02"/);
  assert.equal((await store.readConversation(ctx, two.id)).messages.length, 4);
});

test("costs of the whole shop are not lost in the total of the branches", async () => {
  const r = await look("branch_comparison", APRIL);
  assert.equal(r.data.table.total_of_all_rows["Net sales"], "₹4,256");
  assert.equal(r.data.table.total_of_all_rows["Operating profit"], undefined);
  assert.match(r.data.must_mention.join(" "), /do not add up to the shop's/);
});

test("Tamil and mixed text arrive whole, both ways", async () => {
  const reply = "இன்னைக்கு விற்பனை ₹1,120. நேத்து விட அதிகம் 👟";
  fake.set(lookThenSay([{ name: "sales_summary", input: { period: "today" } }], () => reply));
  const r = await talk({ question: "இன்னைக்கு sales எவ்வளவு?" });
  assert.equal(r.text, reply);
  assert.equal(questionIn(fake.state.requests[0].body), "இன்னைக்கு sales எவ்வளவு?");
  assert.equal((await store.readConversation(ctx, r.id)).messages[1].text, reply);
  assert.deepEqual(r.done.unmatched, []);
});

test("a figure no record holds is pointed out", async () => {
  fake.set(lookThenSay([{ name: "sales_summary", input: APRIL }], () => "Net sales were ₹4,256 and next month will be ₹9,999, up 57%."));
  const r = await talk({ question: "April sales?" });
  assert.deepEqual(r.done.unmatched, ["₹9,999", "57%"]);
  assert.deepEqual((await store.readConversation(ctx, r.id)).messages[1].unmatched, ["₹9,999", "57%"]);
});

test("arguments that do not fit are refused in words, and the model may correct them", async () => {
  fake.set((body, n) => (n === 1 ? { calls: [{ name: "sales_summary", input: { period: "next_decade" } }, { name: "drop_table", input: {} }] } : n === 2 ? { calls: [{ name: "sales_summary", input: { period: "today", branch: "Madurai" } }] } : { text: `No such branch. ${resultsIn(body)[0].includes("Main, Second")}` }));
  const r = await talk({ question: "Madurai branch sales today?" });
  assert.equal(r.text, "No such branch. true");
  assert.equal(r.blocks.length, 0);
  assert.deepEqual(r.tools.filter((t) => t.state !== "running").map((t) => t.state), ["failed", "failed", "failed"]);
});

test("lookups are limited, and the last request may not ask for more", async () => {
  fake.set((body, n) => (body.tool_choice.type === "none" ? { text: "That is all I could read." } : { calls: [1, 2, 3].map((i) => ({ name: "dead_stock", input: { days: 10 * n + i } })) }));
  const r = await talk({ question: "Dig deep" });
  assert.equal(r.text, "That is all I could read.");
  assert.ok(fake.state.requests.length <= 6);
  const u = await s.AiUsage.findOne().sort({ createdAt: -1, _id: -1 }).lean();
  assert.equal(u.lookups, 10);
});

test("the same request twice is asked once", async () => {
  fake.set(() => ({ text: "Vanakkam!" }));
  const requestId = key();
  const one = await talk({ question: "Hello", requestId });
  const two = await talk({ question: "Hello", requestId });
  assert.equal(fake.state.requests.length, 1);
  assert.deepEqual([two.id, two.text, two.done.messageId], [one.id, "Vanakkam!", one.done.messageId]);
  const [a, b] = await Promise.all([1, 2].map(() => talk({ question: "Twice at once", requestId: "same-request-id-0001" })));
  assert.equal([a, b].filter((x) => x.done).length >= 1, true);
  assert.equal(await s.AiMessage.countDocuments({ requestId: "same-request-id-0001" }), 1);
});

test("one answer at a time in a conversation", async () => {
  fake.set(() => ({ text: "A long answer that takes its time.", slow: 60 }));
  const first = talk({ question: "Slow one" });
  let c;
  for (let i = 0; i < 100 && !c; i++) {
    await new Promise((r) => setTimeout(r, 10));
    c = await s.AiConversation.findOne({ title: "Slow one", busyUntil: { $ne: null } }).lean();
  }
  const second = await talk({ conversationId: String(c._id), question: "And now?" });
  assert.equal(second.error.code, "busy");
  assert.ok((await first).done);
  assert.ok((await talk({ conversationId: String(c._id), question: "And now?" })).done);
});

test("stopping keeps what was written and ends the request", async () => {
  fake.set(() => ({ text: "One two three four five six seven eight nine ten eleven twelve.", slow: 50 }));
  const stop = new AbortController();
  const events = [];
  await ask({ question: "Count", requestId: key() }, { ctx, reauthorize: async () => ctx, signal: stop.signal, emit: (e) => (events.push(e), events.filter((x) => x.type === "text").length === 2 && stop.abort()) });
  assert.equal(events.at(-1).status, "stopped");
  const c = await store.readConversation(ctx, events[0].conversationId);
  assert.equal(c.messages[1].status, "stopped");
  assert.ok(c.messages[1].text.startsWith("One two") && !c.messages[1].text.includes("twelve"));
  assert.equal(c.busy, false);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(fake.state.open, 0, "the connection to the service is closed");
});

test("answering again replaces the old answer", async () => {
  fake.set(() => ({ text: "First." }));
  const one = await talk({ question: "Try me" });
  fake.set(() => ({ text: "Second." }));
  const two = await talk({ conversationId: one.id, retry: one.questionId });
  const c = await store.readConversation(ctx, one.id);
  assert.deepEqual(c.messages.map((m) => m.text), ["Try me", "Second."]);
  assert.equal(two.text, "Second.");
});

test("conversations and usage records are set to delete themselves", () => {
  for (const m of ["AiConversation", "AiMessage", "AiUsage"]) assert.ok(s[m].schema.indexes().some(([, o]) => "expireAfterSeconds" in o), m);
});

test("history: rename, search, pages, delete, retention", async () => {
  fake.set(() => ({ text: "Fine." }));
  const { id } = await talk({ question: "Where is the zebra sandal?" });
  assert.deepEqual(await store.renameConversation(ctx, id, "Stripes"), { ok: true });
  assert.deepEqual((await store.listConversations(ctx, { q: "zebra" })).rows.map((r) => r.title), ["Stripes"], "found by the question, too");
  for (let i = 0; i < 30; i++) await s.AiConversation.create({ shopId: s.alpha._id, userId: s.people.owner._id, title: `Old ${i}`, lastAt: new Date("2026-04-01"), expiresAt: new Date("2026-07-01") });
  const one = await store.listConversations(ctx, {});
  const two = await store.listConversations(ctx, { before: one.next });
  assert.equal(one.rows.length, 25);
  assert.equal(new Set([...one.rows, ...two.rows].map((r) => r.id)).size, one.rows.length + two.rows.length, "no row twice");
  await saveAiSettings(ctx, { ...settings, retentionDays: 7 });
  const c = await s.AiConversation.findById(id).lean();
  assert.equal(c.expiresAt.getTime(), c.lastAt.getTime() + 7 * 864e5);
  assert.equal((await s.AiMessage.findOne({ conversationId: id }).lean()).expiresAt.getTime(), c.expiresAt.getTime());
  await saveAiSettings(ctx, settings);
  assert.deepEqual(await store.deleteConversation(ctx, id), { ok: true });
  assert.equal(await s.AiMessage.countDocuments({ conversationId: id }), 0);
});

test("limits: a person's day, the shop's month, and the free daily allowance", async () => {
  fake.set(() => ({ text: "Ok." }));
  const today = "2026-05-02";
  const used = settings.dailyPerPerson - (await usage.questionsLeft(ctx, settings, today));
  await saveAiSettings(ctx, { ...settings, dailyPerPerson: used + 2 });
  // Five at the same moment, two places left.
  const many = await Promise.all([1, 2, 3, 4, 5].map((i) => talk({ question: `At once ${i}` })));
  assert.deepEqual(many.map((r) => r.error?.code ?? "ok").sort(), ["ok", "ok", "user_limit", "user_limit", "user_limit"]);
  await saveAiSettings(ctx, { ...settings, monthlyPerShop: 1 });
  assert.equal((await talk({ question: "More?" })).error.code, "shop_limit");
  await saveAiSettings(ctx, settings);
  process.env.AI_FREE_DAILY_NEURONS = "10";
  const calls = fake.state.requests.length;
  assert.equal((await talk({ question: "More?" })).error.code, "free_limit");
  assert.equal(fake.state.requests.length, calls, "nothing was sent");
  delete process.env.AI_FREE_DAILY_NEURONS;
});

test("a failure of the service is told plainly, saved as failed, and not counted", async () => {
  const today = "2026-05-02";
  const left = await usage.questionsLeft(ctx, settings, today);
  const cases = [[{ status: 401, type: "authentication_error" }, "invalid_key"], [{ status: 400, type: "invalid_request_error" }, "bad_response"], [{ status: 402 }, "quota"], [{ status: 429, code: 3036 }, "free_limit"], [{ status: 403, code: 5035 }, "not_configured"], [{ status: 404, type: "not_found_error" }, "not_configured"], [{ text: "", stop: "refusal" }, "refused"], [{ text: "Half an ans", cut: true }, null]];
  for (const [a, code] of cases) {
    fake.set(() => a);
    const r = await talk({ question: `Case ${code}` });
    assert.ok(r.error, JSON.stringify(r.events));
    if (code) assert.equal(r.error.code, code);
    assert.doesNotMatch(r.error.message, /simulated|\d{3}|Error|stack/);
  }
  // The refusal is an answer of the service and counts; the others do not.
  assert.equal(await usage.questionsLeft(ctx, settings, today), left - 1);
});

test("a busy service is asked again, twice at most", async () => {
  fake.set((_, n) => (n < 3 ? { status: 529, type: "overloaded_error", headers: { "retry-after-ms": "5" } } : { text: "Here now." }));
  assert.equal((await talk({ question: "Overloaded" })).text, "Here now.");
  assert.equal(fake.state.requests.length, 3);
  fake.set(() => ({ status: 429, type: "rate_limit_error", headers: { "retry-after-ms": "5" } }));
  assert.equal((await talk({ question: "Limited" })).error.code, "rate_limited");
  assert.equal(fake.state.requests.length, 3);
  fake.set(() => ({ status: 429, code: 3036 }));
  assert.equal((await talk({ question: "Used up" })).error.code, "free_limit");
  assert.equal(fake.state.requests.length, 1, "a used-up allowance is not asked again");
});

test("tool arguments that are not JSON run nothing", async () => {
  fake.set(() => ({ calls: [{ name: "sales_summary", json: '{"period": "tod' }] }));
  const r = await talk({ question: "Broken" });
  assert.ok(r.error || r.tools.every((t) => t.state !== "done"));
  assert.equal(r.blocks.length, 0);
});

test("long results are shortened by whole rows", () => {
  const big = { table: { rows: Array.from({ length: 900 }, (_, i) => [`Shoe ${i}`, "₹1,234"]) } };
  const small = shorten(big);
  assert.ok(JSON.stringify(small).length <= 7000 && small.shortened);
  assert.ok(small.table.rows.every((r) => r[1] === "₹1,234"));
});

test("suggestions and specs fit the role; every tool has words and a schema", async () => {
  const [manager, staff] = [await s.as("manager"), await s.as("staff")];
  const owner = await openAssistant(ctx);
  assert.equal(owner.state, "ready");
  for (const who of [manager, staff]) {
    const o = await openAssistant(who);
    assert.doesNotMatch(o.suggestions.map((x) => x.text).join(" "), /profit|supplier|expenses/i);
    assert.doesNotMatch(toolSpecs(who).map((t) => t.name).join(" "), /profit|supplier_dues|gst|expense/);
  }
  assert.ok(toolSpecs(ctx).every((t) => t.description.length > 20 && t.schema.type === "object"));
  assert.equal(new Set(TOOLS.map((t) => t.name)).size, TOOLS.length);
  // No argument of any tool can name a shop, a person or a record id.
  assert.doesNotMatch(JSON.stringify(TOOLS.map((t) => t.input)), /shopId|userId|branchId/);
});

test("what live answers got wrong: dates in one field, how-to steps, whose balance, which branch", async () => {
  const range = await look("sales_summary", { period: "2026-04-01 to 2026-04-30" });
  assert.equal(value(range, "net"), R(4256));
  assert.equal((await runTool(ctx, "sales_summary", { period: "2026-04-31 to 2026-05-01" })).ok, false, "the dates are still checked");

  const one = await look("supplier_dues", { supplier: "Kovai Leather" });
  assert.match(one.data.table.note, /#1 is the supplier asked for/);
  assert.doesNotMatch(one.content, /Kovai/, "the name itself is still withheld");
  assert.doesNotMatch((await look("supplier_dues")).content, /asked for/);

  // The steps are read before the model is asked, so it has nothing to make up.
  let first;
  fake.set((body) => ((first ??= JSON.stringify(body)), { text: "Open Sales.\nopen_page(page='sales')" }));
  const how = await talk({ question: "How do I cancel a bill?" });
  assert.match(first, /find the bill and open it/);
  assert.match(first, /English only/);
  assert.deepEqual([how.done.status, how.text.trim(), how.tools.map((t) => t.state)], ["answered", "Open Sales.", ["running", "done"]]);
});

test("an answer with a gap instead of an amount is never shown: the amount is looked up", async () => {
  await saveAiSettings(ctx, { ...settings, dailyPerPerson: 200 });
  fake.set(lookThenSay([{ name: "sales_summary", input: { period: "today" } }], ([d]) => `Net sales ${d.figures["Net sales"].value}.`));
  const one = await talk({ question: "Today's sales?" });
  const look = lookThenSay([{ name: "sales_summary", input: { period: "yesterday" } }], ([d]) => `Yesterday ${d.figures["Net sales"].value}.`);
  fake.set((body, n) => (n === 1 ? { text: "Yesterday net sales were [figure]." } : look(body)));
  const two = await talk({ conversationId: one.id, question: "Yesterday?" });
  assert.doesNotMatch(two.text, /figure/);
  assert.match(two.text, /^Yesterday ₹/);
  assert.equal(fake.state.requests.length, 3);
  // A model that never learns is asked once more only, and its answer carries a warning.
  fake.set(() => ({ text: "It was [figure]." }));
  const three = await talk({ conversationId: one.id, question: "And the day before?" });
  assert.deepEqual([fake.state.requests.length, three.done.unmatched], [2, ["[figure]"]]);
});

test("a service that stays silent is asked once more, one that had begun to speak is not", async () => {
  const { answer } = await import("@/lib/ai/engine");
  const { AiError } = await import("@/lib/ai/provider/types");
  const run = async (spoke) => {
    let n = 0;
    const provider = {
      id: "compatible", company: "", model: "m",
      async *stream() {
        n++;
        if (n === 1) {
          if (spoke) yield { type: "text", delta: "Net" };
          throw new AiError("timeout");
        }
        yield { type: "text", delta: "Here now." };
        yield { type: "end", text: "Here now.", calls: [], stop: "answer", usage: { input: 1, cached: 0, output: 1 }, model: "m" };
      },
    };
    const r = await answer({ provider, ctx, reauthorize: async () => ctx, turns: [{ role: "user", text: "Hi" }], known: [], signal: new AbortController().signal, emit: () => {} });
    return [n, r.outcome, r.text];
  };
  assert.deepEqual(await run(false), [2, "answered", "Here now."]);
  assert.deepEqual(await run(true), [1, "timeout", "Net"]);
});
