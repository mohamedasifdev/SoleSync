/** The assistant's rules that need no database. */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { unmatchedFigures, withoutFigures } from "@/lib/ai/grounding";
import { findGuides, GUIDES } from "@/lib/ai/knowledge";
import { PAGES } from "@/lib/ai/pages";
import { costMicros } from "@/lib/ai/provider/pricing";
import { aiSettingsOf, DEFAULT_AI } from "@/lib/ai/settings";
import { suggestionsFor } from "@/lib/ai/suggestions";
import { ROLE_PERMISSIONS } from "@/lib/rbac/permissions";

const src = path.resolve("src");
const files = readdirSync(src, { recursive: true }).filter((f) => /\.tsx?$/.test(f) && !f.replaceAll("\\", "/").startsWith("lib/ai/"));
const code = files.map((f) => readFileSync(path.join(src, f), "utf8")).join("\n").replaceAll("&apos;", "'");

test("every label the help names is still on a screen", () => {
  const missing = GUIDES.flatMap((g) => [...g.steps, ...(g.notes ?? [])].flatMap((t) => [...t.matchAll(/"([^"]+)"/g)].map((m) => [g.id, m[1]]))).filter(([, label]) => !code.includes(label));
  assert.deepEqual(missing, []);
});

test("every page the assistant can offer exists", () => {
  for (const [k, p] of Object.entries(PAGES)) {
    const route = p.path.split("?")[0].replace(/^\/reports\/(?!settings).+/, "/reports/[report]");
    assert.ok(existsSync(path.join(src, "app/w/[slug]", route, "page.tsx")), k);
  }
  for (const g of GUIDES) assert.ok(Object.hasOwn(PAGES, g.page), g.id);
});

test("whoever may follow a guide may open its page", () => {
  for (const [role, list] of Object.entries(ROLE_PERMISSIONS)) {
    const has = (p) => list.includes(p);
    for (const g of GUIDES) if (g.allowed(has)) assert.ok(PAGES[g.page].allowed(has), `${role}: ${g.id}`);
  }
});

test("help is found from English, Thunglish and Tamil words", () => {
  const cases = { "How do I create a purchase order?": "purchase-order", "print barcode labels": "labels", "How do I return a product?": "return", "add a cashier": "add-cashier", "enable offline billing": "enable-offline", "prepare an offline counter": "prepare-counter", "send invoice through WhatsApp": "whatsapp", "resolve an offline conflict": "offline-conflict", "check supplier outstanding balances": "supplier-outstanding", "bill eppadi cancel panradhu": "cancel-bill", "WhatsApp la bill epdi anuppuradhu": "whatsapp", "செலவு பதிவு": "record-expense", "exchange size": "exchange" };
  for (const [q, id] of Object.entries(cases)) assert.equal(findGuides(q)[0]?.id, id, q);
  assert.deepEqual(findGuides("weather in Paris"), []);
});

test("figures in an answer are compared with the records", () => {
  const records = ['{"Net sales":"₹4,256.40","change":"280% more","table":[["Shoe","₹1,20,000","12"]]}'];
  const wrong = (t) => unmatchedFigures(t, records);
  assert.deepEqual(wrong("Net sales ₹4,256.40, 280% more. 12 pairs."), []);
  assert.deepEqual(wrong("About ₹4,256 or Rs. 4256"), [], "rounded to the rupee");
  assert.deepEqual(wrong("₹1.2 lakh; ₹1.2L; 1.2 லட்சம் ரூபாய்"), []);
  assert.deepEqual(wrong("₹1.4 lakh"), ["₹1.4 lakh"]);
  assert.deepEqual(wrong("₹5,000 and 13 pairs, 99%"), ["₹5,000", "13 pairs", "99%"]);
  assert.deepEqual(wrong("500 rupees, 45 ரூபாய்"), ["₹500", "₹45"]);
  assert.deepEqual(wrong("In 2026 there are 3 steps on 14 May."), [], "other numbers are left alone");
});

test("cost estimates follow the published prices", () => {
  assert.equal(costMicros("claude-haiku-5-5", { input: 10_000, cached: 8_000, output: 1_000 }), 200 + 80 + 500);
  assert.equal(costMicros("claude-haiku-5-5", { input: 200_000, cached: 0, output: 0 }), 100_000, "long prompts cost more");
  assert.equal(costMicros("claude-haiku-5-5", { input: 10_000, cached: 0, written: 8_000, output: 0 }), 1200, "storing the rules costs a quarter more");
  assert.equal(costMicros("some-new-model", { input: 1, cached: 0, output: 1 }), null);
});

test("settings: off by default, and damaged ones fall back", () => {
  assert.equal(DEFAULT_AI.enabled, false);
  assert.deepEqual(aiSettingsOf(null), DEFAULT_AI);
  assert.deepEqual(aiSettingsOf({ enabled: true, retentionDays: 12345 }), DEFAULT_AI);
});

test("suggestions fit each role", () => {
  for (const role of ["owner", "manager", "staff"]) assert.ok(suggestionsFor((p) => ROLE_PERMISSIONS[role].includes(p)).length >= 4, role);
});

test("nothing in the browser's code can reach a key or the AI service", () => {
  const client = [...readdirSync(src, { recursive: true })].filter((f) => /\.tsx?$/.test(f)).map((f) => [f, readFileSync(path.join(src, f), "utf8")]).filter(([, t]) => /^["']use client["']/.test(t)).map(([f, t]) => [f, t.replace(/^import type .*$/gm, "")]); // types are gone after the build
  for (const [f, t] of client) assert.doesNotMatch(t, /ANTHROPIC|AI_API_KEY|@anthropic-ai|lib\/ai\/(provider|tools|engine|service|store)["'/]/, f);
});

test("a loss written as a profit is reported", () => {
  const records = ['{"rows":[["Main","₹3,136","−₹200 (a loss)"],["Second","₹1,120","₹400"]]}'];
  const wrong = (t) => unmatchedFigures(t, records);
  assert.deepEqual(wrong("Main: ₹3,136 net sales, and **₹200** estimated operating profit."), ["₹200 (a loss in the records)"]);
  for (const t of ["Main made a loss of ₹200.", "Operating profit: **−₹200**", "Main −₹200, Second ₹400", "Main-la ₹200 nashtam", "Main ₹200 (loss)"]) assert.deepEqual(wrong(t), [], t);
  assert.deepEqual(unmatchedFigures("Rent was ₹200.", [...records, '{"rent":"₹200"}']), []);
});

test("earlier answers are passed on without their amounts", () => {
  assert.equal(withoutFigures("Net sales in April 2026 were **₹4,256** (−₹200, 8.5% more), **16 pairs** of UK 7."), "Net sales in April 2026 were **[figure]** ([figure], [figure]% more), **[figure] pairs** of UK 7.");
});
