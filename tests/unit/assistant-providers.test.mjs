/**
 * The adapter for services that speak the "chat completions" protocol, against
 * a SIMULATED one on this computer. No real company's service is called, so
 * this does not show that a certain one accepts these requests.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, beforeEach, test } from "node:test";
import { aiProvider } from "@/lib/ai/provider";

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
const NAMES = ["AI_PROVIDER", "AI_MODEL", "AI_EFFORT", "AI_API_KEY", "AI_BASE_URL", "AI_COMPANY", "ANTHROPIC_API_KEY"];
const setUp = (more = {}) => {
  for (const n of NAMES) delete process.env[n];
  Object.assign(process.env, { AI_PROVIDER: "compatible", AI_MODEL: "some-model", AI_API_KEY: "simulated-key", AI_BASE_URL: `http://127.0.0.1:${server.address().port}/v1/`, AI_COMPANY: "Some Company", ...more });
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

test("only what is set up is used: no other service, no plain http", () => {
  setUp({ AI_API_KEY: "", ANTHROPIC_API_KEY: "simulated-key" });
  assert.equal(aiProvider(), null, "a missing key does not move the shop to another company");
  setUp({ AI_BASE_URL: "http://ai.example.com/v1" });
  assert.equal(aiProvider(), null);
  setUp({ AI_PROVIDER: "typo", ANTHROPIC_API_KEY: "simulated-key" });
  assert.equal(aiProvider(), null);
  setUp({ AI_PROVIDER: "", AI_MODEL: "", ANTHROPIC_API_KEY: "simulated-key" });
  assert.equal(aiProvider().model, "claude-haiku-5-5");
});
