/** Report rules and files that need no database. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { inflateRawSync } from "node:zlib";
import { hasCardNumber } from "@/lib/expenses/validation";
import { parseCsv } from "@/lib/inventory/csv";
import { reportCsv } from "@/lib/reports/csv";
import { reportDocument } from "@/lib/reports/html";
import { reportPdf } from "@/lib/reports/pdf";
import { addMonths, fyStart, previousPeriod, resolvePeriod, stepLabel, stepsIn } from "@/lib/reports/period";
import { swapInsight } from "@/lib/reports/people";
import { DEFAULT_ANALYTICS } from "@/lib/reports/settings";
import { speedOf } from "@/lib/reports/stock";
import { reportXlsx } from "@/lib/reports/xlsx";

const range = (k, today, custom) => {
  const p = resolvePeriod(k, today, custom);
  return [p.from, p.to];
};

test("periods follow the Indian financial year and weeks from Monday", () => {
  assert.deepEqual(range("this_fy", "2026-03-31"), ["2025-04-01", "2026-03-31"]);
  assert.deepEqual(range("this_fy", "2026-04-01"), ["2026-04-01", "2026-04-01"]);
  assert.deepEqual(range("last_fy", "2026-04-01"), ["2025-04-01", "2026-03-31"]);
  assert.deepEqual(range("last_month", "2028-03-15"), ["2028-02-01", "2028-02-29"]);
  assert.deepEqual(range("this_week", "2026-12-27"), ["2026-12-21", "2026-12-27"], "a Sunday belongs to the week that began on Monday");
  assert.deepEqual(range("last_7", "2026-01-03"), ["2025-12-28", "2026-01-03"]);
  assert.deepEqual(range("custom", "2026-05-01", { from: "2026-04-30", to: "2026-04-01" }), ["2026-04-01", "2026-04-30"], "dates the wrong way round");
  assert.deepEqual(range("custom", "2026-05-01", { from: "2026-04-20", to: "2027-01-01" }), ["2026-04-20", "2026-05-01"], "never past today");
  assert.equal(resolvePeriod("custom", "2026-05-01", { from: "2010-01-01", to: "2026-05-01" }).shortened, true);
  assert.equal(fyStart("2026-02-01"), "2025-04-01");
  assert.equal(addMonths("2026-03-31", -1), "2026-02-28");
  assert.equal(stepLabel("2025-04-01", "year"), "FY 2025-26");
  assert.deepEqual(stepsIn({ from: "2026-03-30", to: "2026-04-02" }, "month"), ["2026-03-01", "2026-04-01"]);
});

test("a period is compared with the like one before it", () => {
  const prev = (k, today, c) => Object.values(previousPeriod(resolvePeriod(k, today, c)));
  assert.deepEqual(prev("today", "2026-04-01"), ["2026-03-31", "2026-03-31"]);
  assert.deepEqual(prev("this_month", "2026-03-31"), ["2026-02-01", "2026-02-28"]);
  assert.deepEqual(prev("last_month", "2026-04-10"), ["2026-02-01", "2026-02-28"]);
  assert.deepEqual(prev("this_fy", "2026-05-10"), ["2025-04-01", "2025-05-10"]);
  assert.deepEqual(prev("custom", "2026-05-10", { from: "2026-04-11", to: "2026-04-20" }), ["2026-04-01", "2026-04-10"]);
});

test("fast, slow and dead stock follow the owner's limits, in order", () => {
  const speed = (p) => speedOf({ stock: 5, soldInWindow: 0, days: 30, age: 300, sinceSale: null, soldThisSeasonLastYear: 0, ...p }, DEFAULT_ANALYTICS);
  assert.equal(speed({ age: 5 }), "new", "new goods are never called dead");
  assert.equal(speed({ age: 100 }), "never");
  assert.equal(speed({ age: 300 }), "dead");
  assert.equal(speed({ sinceSale: 70 }), "idle");
  assert.equal(speed({ sinceSale: 200 }), "dead");
  assert.equal(speed({ sinceSale: 200, soldThisSeasonLastYear: 5 }), "seasonal");
  assert.equal(speed({ sinceSale: 1, soldInWindow: 10 }), "fast");
  assert.equal(speed({ sinceSale: 1, soldInWindow: 5 }), "steady");
  assert.equal(speed({ sinceSale: 1, soldInWindow: 1 }), "slow");
  assert.equal(speed({ stock: 0 }), "out");
  assert.equal(speed({ age: null }), "unknown", "no arrival on record");
});

test("a size pattern needs enough exchanges", () => {
  const x = (n) => ({ swaps: [{ system: "uk", from: "8", to: "9", n }], colours: [], same: 0, unclear: 0, otherProduct: 0, pairs: n, exchanges: n });
  assert.deepEqual(swapInsight(x(4), 5), []);
  assert.match(swapInsight(x(9), 5).join(" "), /UK 8 was most often swapped for UK 9: 9 of 9/);
});

test("card numbers are refused, references are not", () => {
  assert.equal(hasCardNumber("paid with 4111 1111 1111 1111"), true);
  assert.equal(hasCardNumber("UTR 412345678901"), false);
  assert.equal(hasCardNumber("card ending 1111"), false);
});

// --- Files ----------------------------------------------------------------------

const head = { shop: "Kovai & Sons <Shoes>", logoUrl: null, gstin: "33ABCDE1234F1Z5", title: "Sales: Products", period: "1 Apr 2026 to 30 Apr 2026", branch: "All branches", compared: "", filters: ["Brand: =cmd()"], generated: "1 May 2026, 9:00 am" };
const make = (rows) => ({
  key: "sales", title: "Sales", charts: [], warnings: ["Two pairs have no cost."], notes: ["Net sales are after returns."],
  metrics: [{ key: "net", label: "Net sales", type: "money", value: -12550, help: "Help" }],
  tables: [{ id: "t", title: "Sales by product: all/any [x]", columns: [{ key: "name", label: "Product", type: "text" }, { key: "sku", label: "SKU", type: "code" }, { key: "date", label: "Date", type: "date" }, { key: "net", label: "Net sales", type: "money", sum: true }, { key: "rate", label: "Rate", type: "pct" }], rows, totals: { net: rows.reduce((n, r) => n + r.cells.net, 0) } }],
});
const row = (i, more = {}) => ({ key: String(i), cells: { name: `Shoe ${i}`, sku: `00${i}`, date: "2026-04-01", net: 129950, rate: 12.5, ...more } });
const nasty = [row(1, { name: '=HYPERLINK("http://x","y")' }), row(2, { name: "+1+1", sku: "0012345678905" }), row(3, { name: "@SUM(A1)" }), row(4, { name: "காலணி <b>&\u0001" })];

/** Reads a zip by its own directory, as a spreadsheet program does. */
function unzip(b) {
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  const out = {};
  for (let at = b.readUInt32LE(end + 16), n = b.readUInt16LE(end + 10); n > 0; n--) {
    const [size, nameLength, from] = [b.readUInt32LE(at + 20), b.readUInt16LE(at + 28), b.readUInt32LE(at + 42)];
    const start = from + 30 + b.readUInt16LE(from + 26) + b.readUInt16LE(from + 28);
    out[b.toString("utf8", at + 46, at + 46 + nameLength)] = inflateRawSync(b.subarray(start, start + size)).toString("utf8");
    at += 46 + nameLength;
  }
  return out;
}

test("Excel files hold numbers, dates and codes as what they are, and no formulas", () => {
  const files = unzip(reportXlsx(make(nasty), head));
  const sheet = files["xl/worksheets/sheet2.xml"];
  assert.ok(!Object.values(files).some((x) => x.includes("<f>")), "no formula anywhere");
  assert.match(sheet, /<t xml:space="preserve">=HYPERLINK\(&quot;http:\/\/x&quot;,&quot;y&quot;\)<\/t>/);
  assert.match(sheet, /<t xml:space="preserve">0012345678905<\/t>/, "leading zeros stay");
  assert.match(sheet, /<v>1299\.5<\/v>/);
  assert.match(sheet, /<v>46113<\/v>/, "1 April 2026 as a date");
  assert.match(sheet, /<v>0\.125<\/v>/);
  assert.match(sheet, /<v>5198<\/v>/, "the total");
  assert.ok(!sheet.includes("\u0001"));
  assert.match(files["xl/workbook.xml"], /name="Sales by product all any x"/);
  assert.match(files["xl/worksheets/sheet1.xml"], /Kovai &amp; Sons &lt;Shoes&gt;/);
});

test("CSV keeps amounts as numbers and disarms formulas", () => {
  const text = reportCsv(make(nasty), head);
  const rows = parseCsv(text);
  const line = (n) => rows.find((r) => r.includes(n));
  assert.ok(line("'+1+1") && line("'@SUM(A1)") && line("'=HYPERLINK(\"http://x\",\"y\")"));
  assert.ok(line("'+1+1").includes("'0012345678905"));
  assert.ok(line("'+1+1").includes("1299.5") && line("'+1+1").includes("2026-04-01"));
  assert.ok(rows.some((r) => r[0] === "Total" && r.includes("5198")));
  assert.ok(!rows.some((r) => r.some((c) => /^[=+@]/.test(c))));
  assert.equal(rows.at(-1)[0], "Powered by SoleSync");
});

test("the print page escapes everything and repeats headings", () => {
  const html = reportDocument(make(nasty), head, null, { nonce: "n", page: false, auto: false });
  assert.ok(html.includes("Kovai &amp; Sons &lt;Shoes&gt;") && !html.includes("<b>&\u0001"));
  assert.ok(html.includes("table-header-group") && html.includes("Powered by SoleSync") && html.includes("₹1,299.50"));
});

test("a long PDF runs over many pages and is cut with a notice, not silently", async () => {
  const pages = (b) => Number(/\/Type \/Pages[\s\S]*?\/Count (\d+)/.exec(b.toString("latin1"))?.[1]);
  const small = await reportPdf(make(nasty), head, null);
  assert.equal(small.subarray(0, 5).toString(), "%PDF-");
  assert.equal(pages(small), 1);
  const long = await reportPdf(make(Array.from({ length: 1000 }, (_, i) => row(i))), head, null);
  assert.ok(pages(long) > 15, String(pages(long)));
});
