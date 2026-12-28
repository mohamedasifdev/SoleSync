import "server-only";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { pageLink, PAGES, type PageKey } from "./pages";
import type { PageLink } from "./types";

/**
 * "Open billing", said aloud. Words are matched against the pages the
 * assistant may offer and nothing else, so no address, code or record can be
 * reached by speaking. The whole sentence has to be a command: a question
 * that merely names a page goes to the assistant. No AI service is asked.
 */

const NAMES: Partial<Record<PageKey, string>> = {
  dashboard: "dashboard|home|main page|டாஷ்போர்டு|டேஷ்போர்டு|முகப்பு",
  billing: "billing|billing page|new bill|pos|counter|பில்லிங்|புது பில்|பில் போடும்",
  held_bills: "held bills|bills on hold",
  sales: "sales|bills|sales page|சேல்ஸ்|விற்பனை",
  daily_summary: "daily summary|day summary",
  returns: "returns|return|exchange|ரிட்டர்ன்|ரிட்டர்ன்ஸ்",
  customers: "customers|customer|customer list|கஸ்டமர்|கஸ்டமர்ஸ்|வாடிக்கையாளர்கள்",
  products: "products|product list|catalogue|ப்ராடக்ட்ஸ்|பொருட்கள்",
  low_stock: "low stock|low stock products|products low in stock|லோ ஸ்டாக்|லோ ஸ்டாக் ப்ராடக்ட்ஸ்|குறைந்த ஸ்டாக்",
  out_of_stock: "out of stock|out of stock products|finished stock|அவுட் ஆஃப் ஸ்டாக்",
  inventory: "inventory|stock|stock page|இன்வென்டரி|இன்வெண்டரி|ஸ்டாக்|சரக்கு",
  transfers: "transfers|transfer|stock transfers|stock transfer|ஸ்டாக் டிரான்ஸ்ஃபர்",
  stock_counts: "stock count|stock counts|counting",
  barcodes: "barcode|barcodes|barcode generator|barcode page|qr code|பார்கோடு|பார்கோட்",
  print_labels: "print labels|labels|label printing|லேபிள்|லேபிள்ஸ்",
  purchases: "purchases|purchase|பர்ச்சேஸ்|கொள்முதல்",
  purchase_orders: "purchase orders|purchase order",
  supplier_payments: "supplier payments|supplier payment",
  suppliers: "suppliers|supplier|supplier management|supplier list|சப்ளையர்|சப்ளையர்ஸ்",
  expenses: "expenses|expense|expense page|எக்ஸ்பென்ஸ்|எக்ஸ்பென்சஸ்|செலவு|செலவுகள்",
  reports: "reports|report|all reports|ரிப்போர்ட்|ரிப்போர்ட்ஸ்|அறிக்கை|அறிக்கைகள்",
  sales_today: "today's sales report|todays sales report|today sales report|sales report|today's sales|today sales|சேல்ஸ் ரிப்போர்ட்|இன்னைக்கு சேல்ஸ் ரிப்போர்ட்|இன்றைய விற்பனை அறிக்கை",
  profit_report: "profit and loss|profit report|profit and loss report|p and l|ப்ராஃபிட் ரிப்போர்ட்",
  intelligence: "retail intelligence|intelligence|forecast|forecasts|demand forecast|ஃபோர்காஸ்ட்",
  restock: "restock|restock page|restock advice|ரீஸ்டாக்",
  slow_stock: "slow stock|dead stock|டெட் ஸ்டாக்",
  picture_search: "picture search|photo search|visual search|image search|search by picture|போட்டோ சர்ச்",
  offline_billing: "sync centre|sync center|sync|offline billing|offline|சிங்க் சென்டர்|ஆஃப்லைன் பில்லிங்",
  offline_review: "offline bills|offline review",
  offline_counters: "counters|offline counters",
  branches: "branches|branch list|பிராஞ்ச்|கிளைகள்",
  team: "team|staff|staff list|team members",
  billing_settings: "billing settings|return settings",
  receipt_settings: "invoice settings|receipt settings",
  ai_settings: "ai settings|assistant settings|voice settings|ஏஐ செட்டிங்ஸ்",
};

const plain = (s: string) => s.normalize("NFC").toLowerCase().replace(/[’]/g, "'").replace(/[^\p{L}\p{M}\p{N}']+/gu, " ").replace(/\s+/g, " ").trim();
const BEFORE = /^(?:(?:please|now|ok|okay|solesync|hey solesync|can you|could you) )*(?:open(?: up)?|show(?: me)?|go(?: back)? to|take me to|launch) (?:the |my |our )?(.+)$/u;
const AFTER = /^(.+?)(?: page| பேஜ்| பக்கம்| பக்கத்தை)?(?:-?(?:a|ah|ai|ஐ|அ))? (?:open(?: up)?(?: (?:pannu|pannunga|pannidu|panni kaattu|பண்ணு|பண்ணுங்க))?|kaattu|kaatu|kaami|thira|thirangal|ஓபன்(?: (?:பண்ணு|பண்ணுங்க|பண்ணுங்கள்|செய்))?|திற|திறங்கள்|திறக்கவும்|காட்டு|காட்டுங்க|காட்டுங்கள்|போ)$/u;

export type Command = { kind: "go"; name: string; page: PageLink } | { kind: "refused"; name: string } | { kind: "none" };

/** The page a whole sentence asks for, whoever asks. */
export function pageCommand(words: string): PageKey | null {
  const said = plain(words);
  if (!said || said.length > 80) return null;
  const target = (said.match(BEFORE)?.[1] ?? said.match(AFTER)?.[1])?.replace(/ (?:page|screen|now|please)$/u, "").trim();
  if (!target) return null;
  for (const [key, names] of Object.entries(NAMES)) if (names.split("|").some((n) => n === target || n === `${target} page`)) return key as PageKey;
  return null;
}

export function navigate(ctx: WorkspaceContext, words: string): Command {
  const key = pageCommand(words);
  if (!key) return { kind: "none" };
  const name = PAGES[key].label.replace(/^(?:Open|Show) (?:the )?/, "");
  return PAGES[key].allowed((p) => can(ctx, p)) ? { kind: "go", name, page: pageLink(ctx.shop.slug, key) } : { kind: "refused", name };
}
