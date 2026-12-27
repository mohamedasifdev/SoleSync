/**
 * A SIMULATED AI service: a small local server that speaks both the Messages
 * API and, at /chat/completions, the protocol of Cloudflare Workers AI, over
 * real HTTP, so SoleSync's own code runs unchanged. brain always sees a request
 * in the shape of the Messages API. Its answers are written by the test. Nothing here shows how a real
 * model understands a question; that needs a key and `npm run ai:check`.
 *
 * brain(request, n) returns for the n-th request (from 1):
 *   { text }                     an answer, in small pieces
 *   { calls: [{ name, input }] } lookups, with `text` before them if given
 *   { status, type, code }             an HTTP error
 *   { cut: true, text }          a connection that breaks halfway
 *   { slow: ms }                 waits before each piece
 *   { stop }                     another stop_reason, such as "refusal"
 */
import { createServer } from "node:http";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function fakeClaude(brain) {
  const state = { requests: [], open: 0, brain };
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const given = JSON.parse(raw || "{}");
    const chat = req.url.endsWith("/chat/completions");
    const body = chat ? asMessages(given) : given;
    state.requests.push({ body, given, url: req.url, key: req.headers["x-api-key"] ?? req.headers.authorization?.replace("Bearer ", "") });
    const a = await state.brain(body, state.requests.length);
    if (a.status) {
      res.writeHead(a.status, { "content-type": "application/json", ...(a.headers ?? {}) });
      return res.end(JSON.stringify(chat ? { success: false, errors: [{ code: a.code ?? 0, message: "simulated" }] } : { type: "error", error: { type: a.type ?? "api_error", message: "simulated" } }));
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    state.open++;
    let gone = false;
    res.on("close", () => {
      gone = true;
      state.open--;
    });
    if (chat) {
      const say = (delta, finish_reason = null) => !gone && res.write(`data: ${JSON.stringify({ id: "x", model: given.model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
      for (const piece of (a.text ?? "").match(/[\s\S]{1,12}/gu) ?? []) {
        if (a.slow) await wait(a.slow);
        if (gone) return;
        say({ content: piece });
      }
      if (a.cut) return res.destroy();
      (a.calls ?? []).forEach((c, index) => say({ tool_calls: [{ index, id: `call_${state.requests.length}_${index}`, type: "function", function: { name: c.name, arguments: c.json ?? JSON.stringify(c.input ?? {}) } }] }));
      say({}, a.stop === "refusal" ? "content_filter" : a.calls?.length ? "tool_calls" : "stop");
      res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 2000, completion_tokens: 100 } })}\n\ndata: [DONE]\n\n`);
      return res.end();
    }
    const send = (type, data) => !gone && res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send("message_start", { message: { id: `msg_${state.requests.length}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 200, cache_read_input_tokens: 1800, cache_creation_input_tokens: 0, output_tokens: 1 } } });
    let i = 0;
    if (a.thinking) {
      send("content_block_start", { index: i, content_block: { type: "thinking", thinking: "", signature: "" } });
      send("content_block_delta", { index: i, delta: { type: "signature_delta", signature: "simulated" } });
      send("content_block_stop", { index: i++ });
    }
    if (a.text) {
      send("content_block_start", { index: i, content_block: { type: "text", text: "" } });
      for (const piece of a.text.match(/[\s\S]{1,12}/gu)) {
        if (a.slow) await wait(a.slow);
        if (gone) return;
        send("content_block_delta", { index: i, delta: { type: "text_delta", text: piece } });
      }
      if (a.cut) return res.destroy();
      send("content_block_stop", { index: i++ });
    }
    if (a.cut) return res.destroy();
    for (const c of a.calls ?? []) {
      send("content_block_start", { index: i, content_block: { type: "tool_use", id: `toolu_${state.requests.length}_${i}`, name: c.name, input: {} } });
      send("content_block_delta", { index: i, delta: { type: "input_json_delta", partial_json: c.json ?? JSON.stringify(c.input ?? {}) } });
      send("content_block_stop", { index: i++ });
    }
    send("message_delta", { delta: { stop_reason: a.stop ?? (a.calls?.length ? "tool_use" : "end_turn"), stop_sequence: null }, usage: { output_tokens: 100 } });
    send("message_stop", {});
    res.end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, state, set: (b) => ((state.brain = b), (state.requests.length = 0)), close: () => (server.closeAllConnections(), new Promise((r) => server.close(r))) };
}

function asMessages(b) {
  const messages = [];
  for (const m of b.messages.filter((x) => x.role !== "system")) {
    if (m.role === "tool") {
      const block = { type: "tool_result", tool_use_id: m.tool_call_id, content: m.content };
      if (Array.isArray(messages.at(-1).content) && messages.at(-1).role === "user") messages.at(-1).content.push(block);
      else messages.push({ role: "user", content: [block] });
    } else messages.push({ role: m.role, content: m.tool_calls ? m.tool_calls.map((c) => ({ type: "tool_use", id: c.id, name: c.function.name, input: JSON.parse(c.function.arguments) })) : m.content });
  }
  return { model: b.model, max_tokens: b.max_tokens, system: [{ type: "text", text: b.messages[0].content }], messages, tools: b.tools.map((t) => ({ name: t.function.name, description: t.function.description, input_schema: t.function.parameters })), tool_choice: { type: b.tool_choice } };
}

/** Environment for SoleSync as it is shipped: Cloudflare's free plan, here simulated. */
export const freeEnv = (fake) => ({ AI_PROVIDER: "", AI_MODEL: "", AI_EFFORT: "", AI_ALLOW_PAID: "", CLOUDFLARE_ACCOUNT_ID: "0".repeat(32), CLOUDFLARE_AI_TOKEN: "simulated-key", AI_BASE_URL: fake.url });

/** The newest results of lookups in a request, as text. */
export const resultsIn = (body) => {
  const last = body.messages.at(-1);
  return Array.isArray(last?.content) ? last.content.filter((b) => b.type === "tool_result").map((b) => (typeof b.content === "string" ? b.content : b.content.map((x) => x.text).join(""))) : [];
};
export const questionIn = (body) => {
  const words = body.messages.filter((m) => m.role === "user" && typeof m.content === "string").at(-1)?.content ?? "";
  return words.split("[Question]\n").at(-1);
};
