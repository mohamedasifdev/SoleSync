import type { Chart, Metric, Table } from "@/lib/reports/types";

/**
 * What the assistant's server sends to a screen. Every card is built by the
 * server from checked records, never by the language model, so a card can only
 * hold what the member may see. Pure types, safe on the client.
 */

export type StockLine = { id: string; size: string; colour: string; hex: string; pricePaise: number; /** Free to sell: set-aside pairs are not in it. */ available: number; held: number; branches: { name: string; available: number }[] };
export type ProductItem = {
  id: string;
  name: string;
  article: string;
  brand: string;
  category: string;
  image: string | null;
  sizeSystem: string;
  mrpPaise: number;
  fromPaise: number;
  toPaise: number;
  available: number;
  held: number;
  lines: StockLine[];
  moreLines: number;
  href: string;
};
export type Insight = {
  key: string;
  tone: "act" | "watch";
  title: string;
  /** The records it comes from, already written out. */
  data: string;
  period: string;
  why: string;
  action: string;
  limits: string;
  href: string;
  linkLabel: string;
};
export type PageLink = { label: string; note: string; href: string };

export type Block =
  | { kind: "report"; id: string; title: string; period: string; branch: string; compared: string; asOf: string; metrics: Metric[]; chart: Chart | null; table: Table | null; warnings: string[]; href: string | null }
  | { kind: "products"; id: string; title: string; note: string; asOf: string; items: ProductItem[]; total: number }
  | { kind: "insights"; id: string; asOf: string; items: Insight[]; checked: string[] }
  | { kind: "links"; id: string; items: PageLink[] };

export const AI_ERRORS = {
  off: "The AI assistant is turned off for this shop.",
  role: "The owner has not opened the AI assistant for your role.",
  not_configured: "The AI assistant is not connected to an AI service yet. Reports and every other page work as usual.",
  invalid_key: "The AI service refused SoleSync's key. The person who runs SoleSync has to check it.",
  unavailable: "The AI service is not answering right now. Try again in a minute.",
  rate_limited: "The AI service is busy. Wait a moment and try again.",
  quota: "The AI service has reached its spending limit or has no credit left. The person who runs SoleSync has to check it.",
  free_limit: "Today's free AI allowance is used up. It starts again at 5:30 am India time. Reports and \"Check what needs attention\" still work.",
  timeout: "The answer took too long, so it was stopped. Try again, or ask for a shorter period.",
  bad_response: "The AI service sent an answer that could not be used. Try again.",
  refused: "The AI service declined to answer this. Try asking in another way.",
  too_long: "This conversation is too long for the AI service. Start a new one.",
  cancelled: "Stopped.",
  user_limit: "You have reached today's number of questions. It starts again tomorrow.",
  shop_limit: "Your shop has reached this month's number of questions.",
  platform_limit: "The assistant has reached SoleSync's limit for now. Reports still show every figure.",
  too_fast: "You are asking very quickly. Wait a moment and try again.",
  busy: "The assistant is still answering in this conversation.",
  empty: "Type a question first.",
  not_found: "This conversation was not found.",
  failed: "Something went wrong while answering. Try again.",
} as const;
export type AiErrorCode = keyof typeof AI_ERRORS;

/** One line of the answer stream (newline-separated JSON). */
export type ChatEvent =
  | { type: "start"; conversationId: string; title: string; questionId: string }
  | { type: "tool"; id: string; label: string; state: "running" | "done" | "failed" }
  | { type: "text"; delta: string }
  | { type: "block"; block: Block }
  | { type: "done"; messageId: string; status: "answered" | "stopped"; unmatched: string[] }
  | { type: "error"; code: AiErrorCode; message: string; messageId?: string };

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  status: "answered" | "stopped" | "failed";
  at: string;
  /** Figures can be looked up again, with today's permissions. */
  figures: boolean;
  /** Amounts in the text that no record of this answer contains. */
  unmatched: string[];
  /** The answer used something the member may no longer open, so its text is withheld. */
  hidden: boolean;
};
export type ConversationRow = { id: string; title: string; lastAt: string };
export type Suggestion = { text: string; group: string };

export const MAX_QUESTION = 1000;
