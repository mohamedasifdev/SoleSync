import type { PageKey } from "./pages";
import type { Has } from "./tools/common";

/**
 * How to do things in SoleSync, for the assistant's help answers. Words in
 * "double quotes" are labels on the screen; tests/unit/assistant.test.mjs
 * checks that every one of them is still in the app, so a renamed button
 * shows up here as a failing test. Add an entry when a feature is added.
 */
export type Guide = {
  id: string;
  title: string;
  /** Other words people use, also Tamil and Thunglish. */
  words: string;
  steps: string[];
  notes?: string[];
  /** Who can do it, in words, for people who cannot. */
  who: string;
  allowed: (has: Has) => boolean;
  page: PageKey;
};

export const GUIDES: readonly Guide[] = [
  {
    id: "new-bill",
    title: "Make a bill",
    words: "sale sell billing pos counter invoice bill podu panna eppadi பில் விற்பனை",
    steps: ["Open Billing / POS.", "Scan the pair, or search and tap its size. Change the quantity or add a discount if you may.", "Choose a customer if they want their name on the bill. Otherwise it stays \"Walk-in customer\".", "Press \"Take payment\", enter how they pay, and press \"Complete sale\".", "Print the bill, or send it by WhatsApp or email."],
    notes: ["\"Hold bill\" keeps an unfinished bill for later. It takes nothing from stock."],
    who: "Everyone who bills",
    allowed: (h) => h("billing.operate"),
    page: "billing",
  },
  {
    id: "forecast",
    title: "See forecasts and what to order",
    words: "forecast demand predict prediction future next month week reorder restock suggestion retail intelligence order enna vaanganum",
    steps: ["Open Retail intelligence. The first visit of a day calculates the forecast; \"Calculate again\" does it at any time.", "\"Restock\" lists what to order by size and colour, with the reason under \"Why\".", "Tick products and press \"Prepare purchase order\". A draft opens for you to check, change and save yourself.", "\"Slow stock\", \"Branches\" and \"Alerts\" show what does not sell, what to move, and what to look at."],
    notes: ["Every figure is an estimate with a likely range. \"Data & accuracy\" shows how far earlier forecasts were off.", "Nothing is ordered, moved or priced by itself."],
    who: "The owner and branch managers",
    allowed: (h) => h("intelligence.view"),
    page: "intelligence",
  },
  {
    id: "picture-search",
    title: "Find a product from a photo",
    words: "picture photo image camera visual search similar shoe look alike padam photo vachu thedu",
    steps: ["Open Picture search.", "Press \"Use camera\" or \"Choose a photo\". One shoe from the side, in good light, works best.", "If several things are in the photo, press \"Choose a part\" and drag a box around the shoe.", "Open a result to see its sizes and stock, or press \"Bill it\"."],
    notes: ["The owner has to prepare the product pictures once before anyone can search.", "Alike pictures do not prove that it is the same model or a genuine one."],
    who: "Everyone, once the owner has turned it on",
    allowed: (h) => h("visual.search"),
    page: "picture_search",
  },
  {
    id: "discount-approval",
    title: "Get a discount approved",
    words: "discount limit approval waiting approve thallupadi தள்ளுபடி",
    steps: ["On the bill, enter the discount. If it is above your limit, press \"Send for approval\".", "An owner, or a manager within their own limit, opens \"Held bills\" and decides.", "Open the bill again from there and take the payment."],
    notes: ["The owner sets the limits under \"Billing settings\"."],
    who: "Cashiers and managers ask; owners and managers decide",
    allowed: (h) => h("billing.operate"),
    page: "held_bills",
  },
  {
    id: "return",
    title: "Return a product",
    words: "refund give back money customer return pannanum thiruppi திரும்ப ரிட்டர்ன்",
    steps: ["Open Returns and search by bill number or the customer's mobile number, then open the bill.", "Choose the return, then mark which pairs came back, why, and in what condition.", "Choose how the money is given back and confirm.", "Only pairs marked as fit to sell again go back into stock."],
    notes: ["A return never changes the old bill. It makes a credit note of its own.", "Cashiers can take returns only if the owner allows it under \"Billing settings\"."],
    who: "Owners and managers, and cashiers where the owner allows it",
    allowed: (h) => h("returns.operate"),
    page: "returns",
  },
  {
    id: "exchange",
    title: "Exchange a size or colour",
    words: "swap change size exchange maathanum மாற்ற எக்ஸ்சேஞ்ச்",
    steps: ["Open Returns, find the bill and open it.", "Choose the exchange, mark the pairs that came back, their reason and condition.", "Tap the size the customer takes instead.", "Collect or give back only the difference, and confirm."],
    who: "Owners and managers, and cashiers where the owner allows it",
    allowed: (h) => h("returns.operate"),
    page: "returns",
  },
  {
    id: "cancel-bill",
    title: "Cancel a bill",
    words: "wrong bill delete mistake void cancel ரத்து",
    steps: ["Open Sales, find the bill and open it.", "Press \"Cancel bill\", give the reason and the condition of the goods, and confirm."],
    notes: ["The bill stays on record as cancelled. The money is given back by the methods it was paid with."],
    who: "Owners and managers",
    allowed: (h) => h("sales.cancel"),
    page: "sales",
  },
  {
    id: "whatsapp",
    title: "Send an invoice through WhatsApp",
    words: "share bill whatsapp email print pdf qr receipt anuppu அனுப்ப வாட்ஸ்அப்",
    steps: ["Open the bill from Sales, or use the buttons right after a sale.", "Press \"WhatsApp\" and check the customer's number.", "WhatsApp opens with the message typed in. Press send there yourself."],
    notes: ["SoleSync cannot see whether the message was sent.", "The same place has \"Print bill\", \"Download PDF\", \"Email\" and \"QR code\"."],
    who: "Everyone, for bills they can open",
    allowed: (h) => h("receipts.share"),
    page: "sales",
  },
  {
    id: "purchase-order",
    title: "Create a purchase order",
    words: "po order supplier buy stock purchase order podanum கொள்முதல் ஆர்டர்",
    steps: ["Open Purchases, then the orders, and press \"New purchase order\".", "Choose the supplier and the branch to deliver to.", "Add products and the pairs of each size.", "Press \"Save draft\". The owner then opens the draft and presses \"Confirm order\"."],
    notes: ["An order does not change stock. Stock is added when the goods are received.", "The assistant cannot create an order for you."],
    who: "Owners and managers; only the owner confirms",
    allowed: (h) => h("purchases.order"),
    page: "new_purchase_order",
  },
  {
    id: "receive-goods",
    title: "Receive goods from a supplier",
    words: "grn delivery arrived inward sarakku vandhuduchu சரக்கு",
    steps: ["Open the purchase order and press \"Receive goods\".", "Enter or scan the pairs that arrived in good condition, and the damaged ones apart.", "Confirm. Good pairs are added to the stock of the order's branch."],
    notes: ["Goods bought without an order go under \"Direct purchase\", which the owner can record."],
    who: "Owners and managers",
    allowed: (h) => h("purchases.receive"),
    page: "purchase_orders",
  },
  {
    id: "supplier-outstanding",
    title: "See what is owed to a supplier",
    words: "supplier outstanding balance ledger due pay evlo kudukkanum பாக்கி சப்ளையர்",
    steps: ["Open Suppliers and choose the supplier.", "The page shows \"You owe\" and \"Overdue\". Open \"Ledger\" for every entry.", "For all suppliers together, open the Suppliers report."],
    who: "The owner",
    allowed: (h) => h("purchases.finance"),
    page: "suppliers",
  },
  {
    id: "supplier-payment",
    title: "Record a supplier payment",
    words: "pay supplier payment advance panam kudu பணம்",
    steps: ["Open the supplier payments under Purchases and press \"Record payment\".", "Choose the supplier, enter the amount and how it was paid.", "Say which invoices it is for, or leave it as an advance, and save."],
    notes: ["The assistant cannot record a payment for you."],
    who: "The owner",
    allowed: (h) => h("purchases.finance"),
    page: "supplier_payments",
  },
  {
    id: "labels",
    title: "Print barcode labels",
    words: "sticker label barcode print price tag பார்கோடு லேபிள்",
    steps: ["Open Barcodes & labels, then \"Print labels\".", "Choose the products or sizes and how many labels of each.", "Choose the label design and check the preview.", "Print, or download the PDF. In the print window choose the label's own paper size, 100% scale and no margins."],
    notes: ["Printing labels never changes stock.", "Sizes without a barcode get one with \"Create missing barcodes\"."],
    who: "Owners and managers, and cashiers the owner allows on the Team page",
    allowed: (h) => h("labels.print"),
    page: "print_labels",
  },
  {
    id: "add-product",
    title: "Add a product",
    words: "new article style create product add pannanum பொருள் சேர்க்க",
    steps: ["Open Products and press \"Add product\".", "Enter the name, article number, prices and GST rate.", "Choose the size system, the sizes and the colours.", "If you already have pairs, enter the opening stock, then press \"Save product\"."],
    notes: ["Many products at once: use Import with a CSV file."],
    who: "The owner",
    allowed: (h) => h("products.manage"),
    page: "add_product",
  },
  {
    id: "import",
    title: "Import products from a spreadsheet",
    words: "excel csv upload bulk import",
    steps: ["Open Products, then \"Import\", and download the template.", "Fill it in and save it as CSV: up to 2 MB and 5,000 rows.", "Choose the file, check the rows marked with problems, and import."],
    who: "The owner",
    allowed: (h) => h("inventory.import"),
    page: "import_products",
  },
  {
    id: "adjust-stock",
    title: "Correct or add stock",
    words: "adjust stock change quantity damaged missing correction இருப்பு திருத்த",
    steps: ["Open the product and find \"Stock by size and colour\".", "Press \"Adjust stock\", choose the reason and enter the pairs.", "Press \"Save stock change\". Every change stays in the stock history."],
    who: "Owners and managers, at their branches",
    allowed: (h) => h("inventory.manage"),
    page: "products",
  },
  {
    id: "transfer",
    title: "Move stock between branches",
    words: "transfer branch move send pairs வேறு கிளை மாற்ற",
    steps: ["Open Inventory, then \"Transfers\".", "Choose the branch it leaves and the branch it goes to.", "Add the sizes and pairs, and confirm. Both branches change at once."],
    who: "The owner",
    allowed: (h) => h("inventory.transfer"),
    page: "transfers",
  },
  {
    id: "stock-count",
    title: "Count the stock",
    words: "stock take physical count audit verify எண்ண ஸ்டாக் கவுண்ட்",
    steps: ["Open Inventory, then \"Stock counts\", and start a new count.", "Choose what to count and press \"Start counting\".", "Scan or enter what is on the shelf, then submit the count.", "Stock is corrected only when the count is approved."],
    who: "Owners and managers count; the owner approves, or a manager the owner allows",
    allowed: (h) => h("counts.manage"),
    page: "stock_counts",
  },
  {
    id: "add-cashier",
    title: "Add a cashier or manager",
    words: "staff employee invite member user role permission aal serka பணியாளர்",
    steps: ["Open Team and enter the person's email address.", "Choose the role and the branches they work at.", "Press \"Send invitation\". They join with the link in the email."],
    notes: ["After they join, \"Also allow\" on the Team page gives one person more, such as printing labels or billing offline."],
    who: "The owner",
    allowed: (h) => h("invitations.manage"),
    page: "team",
  },
  {
    id: "enable-offline",
    title: "Turn on offline billing",
    words: "offline billing enable no internet power net illama இணையம் இல்லாமல் ஆஃப்லைன்",
    steps: ["Open Offline billing, then \"Counters and settings\".", "Tick \"Allow billing without internet\" and choose the rules, then save.", "Give each cashier the permission on the Team page, under \"Also allow\".", "On each billing computer, open Offline billing and press \"Prepare this device\"."],
    who: "The owner",
    allowed: (h) => h("offline.manage"),
    page: "offline_counters",
  },
  {
    id: "prepare-counter",
    title: "Prepare an offline counter",
    words: "prepare counter device pin offline ready thayar தயார்",
    steps: ["While online, open Offline billing on the computer you bill with.", "Press \"Prepare this device\", name the counter and choose a PIN of 6 to 8 digits.", "Wait until products, prices and stock are saved. If the owner approves counters first, it works after the approval.", "Without internet, open SoleSync again and enter the PIN."],
    notes: ["Only pairs set aside for this counter can be sold offline.", "Open it online now and then, so prices and the authorization stay fresh."],
    who: "Owners and managers, and cashiers the owner allows",
    allowed: (h) => h("offline.use") && h("billing.operate"),
    page: "offline_billing",
  },
  {
    id: "offline-conflict",
    title: "Resolve an offline bill that needs review",
    words: "offline conflict sync problem review pending bill not synced சிக்கல்",
    steps: ["Open Offline billing, then \"Bills to review\", and open the bill. It says why it was not recorded.", "Not enough stock: correct the stock first, then press \"Try again\".", "Price, discount or authorization reasons: the owner can press \"Accept and record\". The bill is recorded at what the customer paid.", "If it must not become a sale, the owner presses \"Close without recording\" and writes why. The record is kept."],
    notes: ["Until it is decided, the bill is not in sales, stock or reports."],
    who: "Owners and managers; some reasons only the owner",
    allowed: (h) => h("offline.review"),
    page: "offline_review",
  },
  {
    id: "record-expense",
    title: "Record an expense",
    words: "expense rent salary electricity selavu செலவு",
    steps: ["Open Expenses and press \"Record expense\".", "Enter the title, category, amount, date and how it was paid. Add a receipt if you have one.", "Save. An owner's expense counts at once; a manager's waits for the owner's approval."],
    notes: ["Stock purchases and supplier payments are not expenses. They belong under Purchases."],
    who: "The owner, and managers the owner allows",
    allowed: (h) => h("expenses.manage"),
    page: "expenses",
  },
  {
    id: "export-report",
    title: "Export or print a report",
    words: "excel pdf csv download report print அறிக்கை",
    steps: ["Open Reports, choose the report, and set the period and branch.", "Press \"Export or print\" and choose Excel, CSV, PDF or print."],
    notes: ["\"Save this report\" keeps the filters, so next time it opens with fresh figures."],
    who: "Owners and managers",
    allowed: (h) => h("reports.all") || h("reports.branch"),
    page: "reports",
  },
  {
    id: "stock-rules",
    title: "Change when stock counts as slow or dead",
    words: "dead stock rule slow fast limit days",
    steps: ["Open Reports, then the stock rules.", "Set the days without a sale and the pairs sold in 30 days for each group.", "Press \"Save rules\". Every branch uses the same rules."],
    who: "The owner",
    allowed: (h) => h("reports.all"),
    page: "stock_rules",
  },
  {
    id: "assistant",
    title: "What the assistant can and cannot do",
    words: "ai assistant help capability what can you do enna panna mudiyum உதவி",
    steps: ["Ask in English, Tamil or Thunglish about stock, prices, sales and how to do something in SoleSync.", "It reads your records with your own permissions and shows them in cards.", "It changes nothing: bills, refunds, stock, orders, payments, prices and permissions are always done by a person on their own page."],
    notes: ["It needs the internet. Offline billing works without it.", "Check important figures in the report the card opens."],
    who: "Everyone the owner allows",
    allowed: () => true,
    page: "dashboard",
  },
];

const FILLER = new Set("how to do i a an the in on of for my is can what where please eppadi epdi panna pannanum pannuvadhu solunga sollu enna and or from with into me we you solesync எப்படி என்ன".split(" "));
/** Shop words in Tamil script, by their beginning, since endings change. */
const TAMIL: [string, string][] = [["பில்", "bill"], ["கேன்சல்", "cancel"], ["ரத்து", "cancel"], ["ரிட்டர்ன்", "return"], ["திருப்ப", "return"], ["திரும்ப", "return"], ["ஸ்டாக்", "stock"], ["சரக்கு", "stock"], ["சப்ளையர்", "supplier"], ["கஸ்டமர்", "customer"], ["வாடிக்கையாளர்", "customer"], ["பொருள்", "product"], ["பொருளை", "product"], ["பொருட்க", "product"], ["விலை", "price"], ["செலவு", "expense"], ["அறிக்கை", "report"], ["கிளை", "branch"], ["லேபிள்", "label"], ["பார்கோடு", "barcode"], ["மாற்ற", "transfer"], ["சேர்", "add"]];
const inEnglish = (w: string) => TAMIL.find(([t]) => w.startsWith(t))?.[1] ?? w;
const tokens = (s: string) => (s.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).filter((w) => !FILLER.has(w));
/** "labels" and "label", "returning" and "return" meet at their beginning. */
const alike = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));

/** The best matching guides, by the words they share with the question. */
export function findGuides(question: string, max = 2): Guide[] {
  const asked = [...new Set(tokens(question).flatMap((w) => [w, inEnglish(w)]))];
  if (!asked.length) return [];
  const scored = GUIDES.map((g) => {
    const [title, words, steps] = [tokens(g.title), tokens(g.words), tokens(g.steps.join(" "))];
    const score = asked.reduce((n, w) => n + (title.some((t) => alike(t, w)) ? 3 : 0) + (words.some((t) => alike(t, w)) ? 2 : 0) + (steps.some((t) => alike(t, w)) ? 0.5 : 0), 0);
    return { g, score };
  }).filter((x) => x.score >= 2);
  scored.sort((a, b) => b.score - a.score);
  return scored.filter((x) => x.score >= scored[0].score * 0.6).slice(0, max).map((x) => x.g);
}
