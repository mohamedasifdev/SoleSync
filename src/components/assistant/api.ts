import { AI_ERRORS, type AiErrorCode, type ChatEvent } from "@/lib/ai/types";

/** Talks to the assistant's addresses. Nothing is stored on the device. */

export class AssistantError extends Error {
  constructor(readonly code: AiErrorCode | "network", message: string) {
    super(message);
  }
}
const NETWORK = "SoleSync could not be reached. Check the internet connection and try again.";

async function send(slug: string, path: string, body: unknown, signal?: AbortSignal) {
  let response: Response;
  try {
    response = await fetch(`/api/w/${encodeURIComponent(slug)}/assistant/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store", signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new AssistantError("network", NETWORK);
  }
  if (response.ok) return response;
  const e = (await response.json().catch(() => null)) as { code?: AiErrorCode; message?: string } | null;
  throw new AssistantError(e?.code ?? "failed", e?.message ?? AI_ERRORS.failed);
}

export const call = async <T,>(slug: string, action: string, body: object = {}) => (await (await send(slug, action, body)).json()) as T;

/** Sends a question and hands on each line of the answer. Ends without a final event only if the connection broke. */
export async function chat(slug: string, body: object, signal: AbortSignal, on: (e: ChatEvent) => void) {
  const reader = (await send(slug, "chat", body, signal)).body!.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  let ended = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = rest.split("\n");
      rest = lines.pop()!;
      for (const line of lines) {
        if (!line) continue;
        const e = JSON.parse(line) as ChatEvent;
        ended ||= e.type === "done" || e.type === "error";
        on(e);
      }
      if (done) break;
    }
  } catch (error) {
    if (signal.aborted) throw error;
  }
  if (!ended) throw new AssistantError("network", "The connection broke before the answer was finished. Try again.");
}
