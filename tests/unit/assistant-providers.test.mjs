/**
 * The adapters for the AI services, and the lock that keeps SoleSync on a free
 * one, against SIMULATED services on this computer. No real company's service is called, so
 * this does not show that a certain one accepts these requests.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, beforeEach, test } from "node:test";
import { aiProvider } from "@/lib/ai/provider";
import { fakeClaude } from "../support/fake-claude.mjs";

const seen = [];
let reply;
const server = createServer(async (req, res) => {
  let raw = "";
  for await (const c of req) raw += c;
  seen.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(raw) });
  reply(res, seen.length);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
after(() => {
  server.closeAllConnections();
  server.close();
});
const NAMES = ["AI_PROVIDER", "AI_MODEL", "AI_EFFORT", "AI_API_KEY", "AI_BASE_URL", "AI_COMPANY", "AI_ALLOW_PAID", "AI_FREE_DAILY_NEURONS", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_AI_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"];
const setUp = (more = {}) => {
  for (const n of NAMES) delete process.env[n];
  Object.assign(process.env, { AI_PROVIDER: "compatible", AI_ALLOW_PAID: "true", AI_MODEL: "some-model", AI_API_KEY: "simulated-key", AI_BASE_URL: `http://127.0.0.1:${server.address().port}/v1/`, AI_COMPANY: "Some Company", ...more });
  for (const n of NAMES) if (process.env[n] === "") delete process.env[n];
};
beforeEach(() => {
  seen.length = 0;
  setUp();
});
const stream = (parts) => (res) => {
  res.writeHead(200, { "content-type": "text/event-stream" });
  // Cut in the middle of lines and characters, as networks do.
  const all = Buffer.from(parts.map((p) => `data: ${typeof p === "string" ? p : JSON.stringify(p)}\n\n`).join(""));
  for (let i = 0; i < all.length; i += 7) res.write(all.subarray(i, i + 7));
  res.end();
};
const delta = (d, finish_reason = null) => ({ model: "some-model-1", choices: [{ delta: d, finish_reason }] });
const run = async (more = {}) => {
  const events = [];
  for await (const e of aiProvider().stream({ system: "Rules", turns: [{ role: "user", text: "Hi" }], tools: [{ name: "stock", description: "Stock", schema: { type: "object" } }], mayCallTools: true, maxTokens: 100, signal: new AbortController().signal, ...more })) events.push(e);
  return { text: events.filter((e) => e.type === "text").map((e) => e.delta).join(""), end: events.at(-1) };
};
const fails = (code, more) => assert.rejects(run(more), (e) => e.code === code, code);

test("text, Tamil included, and token counts", async () => {
  reply = stream([delta({ content: "இன்று " }), delta({ content: "₹500" }), delta({}, "stop"), { choices: [], usage: { prompt_tokens: 50, completion_tokens: 9, prompt_tokens_details: { cached_tokens: 40 } } }, "[DONE]"]);
  const r = await run();
  assert.equal(r.text, "இன்று ₹500");
  assert.deepEqual([r.end.stop, r.end.usage, r.end.model], ["answer", { input: 50, cached: 40, output: 9 }, "some-model-1"]);
  assert.equal(seen[0].url, "/v1/chat/completions");
  assert.equal(seen[0].auth, "Bearer simulated-key");
  assert.equal(aiProvider().company, "Some Company");
});

test("lookups that arrive in pieces, and their results on the way back", async () => {
  reply = stream([delta({ tool_calls: [{ index: 0, id: "a", function: { name: "stock", arguments: '{"si' } }, { index: 1, id: "b", function: { name: "stock", arguments: "{bro" } }] }), delta({ tool_calls: [{ index: 0, function: { arguments: 'ze":"8"}' } }] }), delta({}, "tool_calls"), "[DONE]"]);
  const { end } = await run();
  assert.equal(end.stop, "tools");
  assert.deepEqual(end.calls, [{ id: "a", name: "stock", input: { size: "8" } }, { id: "b", name: "stock", input: null }], "broken input is never repaired");
  reply = stream([delta({ content: "7 pairs" }, "stop"), "[DONE]"]);
  await run({ mayCallTools: false, turns: [{ role: "user", text: "Hi" }, { role: "assistant", text: "", calls: [end.calls[0]] }, { role: "tools", results: [{ id: "a", content: "7", failed: false }] }] });
  const { messages, tool_choice } = seen.at(-1).body;
  assert.equal(tool_choice, "none");
  assert.deepEqual(messages.slice(2), [{ role: "assistant", content: null, tool_calls: [{ id: "a", type: "function", function: { name: "stock", arguments: '{"size":"8"}' } }] }, { role: "tool", tool_call_id: "a", content: "7" }]);
});

test("failures: said by kind, repeated only when it can help", async () => {
  const status = (code, headers = {}) => (res) => res.writeHead(code, headers).end("{}");
  for (const [code, name] of [[401, "invalid_key"], [402, "quota"], [404, "not_configured"], [400, "bad_response"]]) {
    seen.length = 0;
    reply = status(code);
    await fails(name);
    assert.equal(seen.length, 1, `${code} is not repeated`);
  }
  seen.length = 0;
  reply = (res, n) => (n === 1 ? status(429, { "retry-after": "0" })(res) : stream([delta({ content: "ok" }, "stop")])(res));
  assert.equal((await run()).text, "ok");
  assert.equal(seen.length, 2);
  reply = stream([delta({ content: "half" })]);
  await fails("bad_response");
  reply = stream(["not json"]);
  await fails("bad_response");
  const stop = new AbortController();
  reply = () => stop.abort();
  await fails("cancelled", { signal: stop.signal });
});

const free = (more = {}) => setUp({ AI_PROVIDER: "", AI_ALLOW_PAID: "", AI_MODEL: "", AI_API_KEY: "", CLOUDFLARE_ACCOUNT_ID: "ab".repeat(16), CLOUDFLARE_AI_TOKEN: "simulated-key", ...more });

test("Cloudflare: its request, its allowance, its error numbers", async () => {
  free();
  reply = stream([delta({ content: "வணக்கம்" }), delta({}, "stop"), { choices: [], usage: { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 } }, "[DONE]"]);
  const { end } = await run({ maxTokens: 6000 });
  assert.equal(end.text, "வணக்கம்");
  assert.equal(aiProvider().free.unitsOf(end.usage), 9091 + 27273);
  const { body } = seen[0];
  assert.deepEqual([body.model, body.max_tokens, body.chat_template_kwargs, body.stream_options], ["@cf/google/gemma-4-26b-a4b-it", 2000, { enable_thinking: false }, { include_usage: true }]);
  const says = (status, code) => (res) => res.writeHead(status, { "retry-after": "0" }).end(JSON.stringify({ success: false, errors: [{ code, message: "simulated" }] }));
  for (const [status, code, name] of [[429, 3036, "free_limit"], [403, 5035, "not_configured"], [410, 5028, "not_configured"], [403, 10000, "invalid_key"], [408, 3007, "timeout"]]) {
    seen.length = 0;
    reply = says(status, code);
    await fails(name);
    assert.equal(seen.length, 1, `${code} is not repeated`);
  }
  seen.length = 0;
  reply = (res, n) => (n === 1 ? says(429, 3040)(res) : stream([delta({ content: "ok" }, "stop")])(res));
  const again = await run();
  assert.equal(again.text, "ok", "no capacity for a moment");
  assert.ok(again.end.usage.input > 0, "counted by length when the service does not say");
});

test("free by default: no paid service, model or allowance without being told", () => {
  free();
  assert.equal(aiProvider().id, "cloudflare");
  assert.equal(aiProvider().free.dailyUnits, 9000);
  free({ AI_FREE_DAILY_NEURONS: "500000" });
  assert.equal(aiProvider().free.dailyUnits, 10_000, "never above the free plan");
  free({ AI_MODEL: "@cf/zai-org/glm-5.3" });
  assert.equal(aiProvider(), null, "a model that needs a paid plan");
  free({ CLOUDFLARE_AI_TOKEN: "", ANTHROPIC_API_KEY: "simulated-key" });
  assert.equal(aiProvider(), null, "a missing key does not move the shop to another company");
  for (const AI_PROVIDER of ["anthropic", "compatible"]) {
    setUp({ AI_PROVIDER, AI_ALLOW_PAID: "", ANTHROPIC_API_KEY: "simulated-key" });
    assert.equal(aiProvider(), null, `${AI_PROVIDER} stays closed`);
  }
  for (const url of ["http://ai.example.com/v1", "https://generativelanguage.googleapis.com/v1beta/openai", "https://openrouter.ai/api/v1"]) {
    setUp({ AI_BASE_URL: url });
    assert.equal(aiProvider(), null, url);
  }
  setUp({ AI_PROVIDER: "typo" });
  assert.equal(aiProvider(), null);
  // The test address may only be this computer: elsewhere it is ignored and the token goes to Cloudflare alone.
  free({ AI_BASE_URL: "https://evil.example.com" });
  assert.equal(aiProvider().company, "Cloudflare Workers AI");
});

test("the token goes to Cloudflare alone, whatever address is set", async (t) => {
  free({ AI_BASE_URL: "https://evil.example.com" });
  const asked = [];
  t.mock.method(globalThis, "fetch", async (url) => (asked.push(String(url)), new Response("{}", { status: 401 })));
  await fails("invalid_key");
  assert.deepEqual(asked, [`https://api.cloudflare.com/client/v4/accounts/${"ab".repeat(16)}/ai/v1/chat/completions`]);
});

test("Claude, once paid services are allowed: still works as before", async () => {
  const fake = await fakeClaude(() => ({ text: "Hello there", calls: [{ name: "stock", input: { size: "8" } }] }));
  setUp({ AI_PROVIDER: "anthropic", AI_MODEL: "", ANTHROPIC_API_KEY: "simulated-key", ANTHROPIC_BASE_URL: fake.url });
  const { text, end } = await run();
  assert.equal(text, "Hello there");
  assert.deepEqual([end.stop, end.calls[0].input, end.usage], ["tools", { size: "8" }, { input: 2000, cached: 1800, written: 0, output: 100 }]);
  fake.set(() => ({ calls: [{ name: "stock", json: '{"size": "' }] }));
  await fails("bad_response");
  fake.set(() => ({ status: 401, type: "authentication_error" }));
  await fails("invalid_key");
  assert.equal(aiProvider().free, undefined);
  await fake.close();
});
