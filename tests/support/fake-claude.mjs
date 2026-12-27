/**
 * A SIMULATED AI service: a small local server that speaks the Messages API
 * over real HTTP, so SoleSync's own code runs unchanged, official SDK
 * included. Its answers are written by the test. Nothing here shows how a real
 * model understands a question; that needs a key and `npm run ai:check`.
 *
 * brain(request, n) returns for the n-th request (from 1):
 *   { text }                     an answer, in small pieces
 *   { calls: [{ name, input }] } lookups, with `text` before them if given
 *   { status, type }             an HTTP error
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
    const body = JSON.parse(raw || "{}");
    state.requests.push({ body, key: req.headers["x-api-key"] });
    const a = await state.brain(body, state.requests.length);
    if (a.status) {
      res.writeHead(a.status, { "content-type": "application/json", ...(a.headers ?? {}) });
      return res.end(JSON.stringify({ type: "error", error: { type: a.type ?? "api_error", message: "simulated" } }));
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    state.open++;
    let gone = false;
    res.on("close", () => {
      gone = true;
      state.open--;
    });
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

/** The newest results of lookups in a request, as text. */
export const resultsIn = (body) => {
  const last = body.messages.at(-1);
  return Array.isArray(last?.content) ? last.content.filter((b) => b.type === "tool_result").map((b) => (typeof b.content === "string" ? b.content : b.content.map((x) => x.text).join(""))) : [];
};
export const questionIn = (body) => {
  const words = body.messages.filter((m) => m.role === "user" && typeof m.content === "string").at(-1)?.content ?? "";
  return words.split("[Question]\n").at(-1);
};
