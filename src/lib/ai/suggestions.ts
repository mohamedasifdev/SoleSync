import type { Has } from "./tools/common";
import type { Suggestion } from "./types";

/** Questions to begin with. Plain data chosen by permission: no request to the AI service, and nobody is offered what they may not ask. */
const LIST: (Suggestion & { allowed: (h: Has) => boolean })[] = [
  { group: "Sales", text: "How are today's sales compared with yesterday?", allowed: (h) => h("reports.all") || h("reports.branch") },
  { group: "Attention", text: "What needs my attention now?", allowed: (h) => h("reports.all") || h("reports.branch") },
  { group: "Forecast", text: "What should I reorder this week?", allowed: (h) => h("intelligence.view") },
  { group: "Profit", text: "What is this month's gross profit?", allowed: (h) => h("reports.all") && h("sales.profit") },
  { group: "Suppliers", text: "Which supplier payments are due?", allowed: (h) => h("purchases.finance") },
  { group: "Stock", text: "Endha size stock kammiya irukku?", allowed: (h) => h("inventory.view") },
  { group: "Sales", text: "Indha maasam best selling products enna?", allowed: (h) => h("reports.all") || h("reports.branch") },
  { group: "Expenses", text: "What are my biggest expenses this month?", allowed: (h) => h("reports.all") && h("expenses.view") },
  { group: "Branches", text: "Compare my branches this month", allowed: (h) => h("reports.all") },
  { group: "Stock", text: "Which products have not sold in 60 days?", allowed: (h) => h("reports.all") || h("reports.branch") },
  { group: "Forecast", text: "Adutha vaaram endha product adhigama sell aagum?", allowed: (h) => h("intelligence.view") },
  { group: "Returns", text: "Which category has the highest return rate?", allowed: (h) => h("reports.all") || h("reports.branch") },
  { group: "Products", text: "Size 8 black slippers stock evlo irukku?", allowed: (h) => h("inventory.view") },
  { group: "Your work", text: "இன்னைக்கு நான் எத்தனை பில் போட்டேன்?", allowed: (h) => h("reports.own") && !h("reports.all") && !h("reports.branch") },
  { group: "Help", text: "How do I exchange a size?", allowed: (h) => h("returns.operate") },
  { group: "Help", text: "How do I send an invoice through WhatsApp?", allowed: (h) => h("receipts.share") },
  { group: "Help", text: "How do I turn on offline billing?", allowed: (h) => h("offline.manage") },
];
export const suggestionsFor = (has: Has, max = 8): Suggestion[] => LIST.filter((s) => s.allowed(has)).slice(0, max).map(({ text, group }) => ({ text, group }));
