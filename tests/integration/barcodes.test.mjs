import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { key, openShop } from "../support/shop.mjs";

let s, reg, over, prod, scan, back;
before(async () => {
  s = await openShop("barcodes");
  reg = await import("@/lib/barcodes/registry");
  over = await import("@/lib/barcodes/overview");
  prod = await import("@/lib/inventory/products");
  scan = await import("@/lib/scanning/resolve");
  back = await import("@/lib/barcodes/backfill");
});
after(() => s?.close());

const actor = { id: "65f0c0ffee65f0c0ffee65f0", name: "Test" };
const look = (ctx, value, workflow = "billing", branch = ctx.shop.slug === "test-alpha" ? s.main : s.betaMain) => scan.resolveScan(ctx, { eventId: key(), value, format: null, branchId: String(branch._id), workflow });

test("a new product gets a stable barcode for every size and colour", async () => {
  const ctx = await s.as("owner");
  const p = await s.product(ctx, "NEW-1");
  assert.equal(p.list.length, 4);
  assert.ok(p.list.every((v) => /^\d{6,}$/.test(v.internalBarcode) && v.internalBarcode === String(100000 + v.itemCode)));
  assert.equal(new Set(p.list.map((v) => v.internalBarcode)).size, 4);
  const before = p.list.map((v) => v.internalBarcode).sort();
  const r = await prod.updateProduct(ctx, p.id, s.productInput("NEW-1B", { name: "Renamed", sellingPrice: "750", sizes: ["7", "8", "9"] }), "Test");
  assert.ok(r.ok, r.message);
  const now = await s.ProductVariant.find({ productId: p.id }).lean();
  assert.equal(now.length, 6);
  assert.deepEqual(now.filter((v) => v.size !== "9").map((v) => v.internalBarcode).sort(), before);
});

test("products made at the same time never share a barcode", async () => {
  const ctx = await s.as("owner");
  const made = await Promise.all(Array.from({ length: 8 }, (_, i) => s.product(ctx, `CC-${i}`, {}, 0)));
  const codes = made.flatMap((p) => p.list.map((v) => v.internalBarcode));
  assert.equal(new Set(codes).size, 32);
  assert.equal(await s.Barcode.countDocuments({ shopId: s.alpha._id, key: { $in: codes }, kind: "internal" }), 32);
});

test("backfill: old items, repeated and at the same time, with a taken number", async () => {
  const ctx = await s.as("owner");
  const p = await s.product(ctx, "OLD-1", {}, 0);
  const ids = p.list.map((v) => v._id);
  // As the data was before barcodes existed, with one box barcode equal to the number an item would get.
  await s.Barcode.deleteMany({ variantId: { $in: ids } });
  await s.ProductVariant.updateMany({ _id: { $in: ids } }, { $unset: { internalBarcode: 1, barcodeIssue: 1 } });
  const taken = String(100000 + p.list[0].itemCode);
  await s.ProductVariant.updateOne({ _id: p.list[1]._id }, { barcode: taken });
  const c = reg.collections();
  const dry = await back.registerTyped(c, { shopId: s.alpha._id }, 100, null, { id: null, name: "" }, true);
  assert.equal(dry.registered, 1);
  assert.equal(await s.Barcode.countDocuments({ variantId: { $in: ids } }), 0, "a dry run writes nothing");
  const runs = await Promise.all([over.generateBatch(ctx, {}, { ...actor, id: ctx.userId }), over.generateBatch(ctx, {}, { ...actor, id: ctx.userId }), over.generateBatch(ctx, {}, { ...actor, id: ctx.userId })]);
  assert.ok(runs.every((r) => r.ok));
  const now = await s.ProductVariant.find({ _id: { $in: ids } }).lean();
  const codes = now.map((v) => v.internalBarcode);
  assert.ok(codes.every(Boolean));
  assert.equal(new Set(codes).size, 4);
  assert.ok(!codes.includes(taken));
  assert.equal((await over.generateBatch(ctx, {}, { ...actor, id: ctx.userId })).done, 0, "a second run changes nothing");
  assert.deepEqual((await s.ProductVariant.find({ _id: { $in: ids } }).lean()).map((v) => v.internalBarcode), codes);
  assert.equal(await s.Barcode.countDocuments({ variantId: { $in: ids }, kind: "internal" }), 4);
});

test("manufacturer barcodes: several per item, checked, unique in the shop", async () => {
  const ctx = await s.as("owner");
  const p = await s.product(ctx, "MF-1");
  const add = (variant, code, productId = p.id) => reg.addBarcode(ctx, { productId, variantId: variant ? String(variant._id) : null, code, format: null, source: "manual" }, { id: ctx.userId, name: "Test" });
  assert.ok((await add(p.v["7B"], "4006381333931")).ok);
  assert.ok((await add(p.v["7B"], "036000291452")).ok);
  assert.ok((await add(p.v["8B"], "0012345")).ok);
  assert.equal((await add(p.v["7T"], "4006381333932")).ok, false, "wrong check digit");
  const clash = await add(p.v["7T"], "0036000291452");
  assert.equal(clash.ok, false, "EAN-13 form of a UPC-A in use");
  assert.equal((await add(p.v["7T"], p.v["8T"].internalBarcode)).ok, false, "a shop barcode of another item");
  for (const [code, v] of [["4006381333931", "7B"], ["036000291452", "7B"], ["0036000291452", "7B"], ["0012345", "8B"]]) assert.equal((await look(ctx, code)).item?.variantId, String(p.v[v]._id), code);
  assert.equal((await look(ctx, "12345")).status, "unknown", "leading zeros matter");
  const both = await Promise.all([add(p.v["7T"], "5901234123457"), add(p.v["8T"], "5901234123457")]);
  assert.equal(both.filter((r) => r.ok).length, 1, "two people linking one code at once");
  // Taking a wrong link away frees the number, and is on record.
  const row = await s.Barcode.findOne({ shopId: s.alpha._id, code: "0012345" }).lean();
  assert.ok((await reg.removeBarcode(ctx, String(row._id))).ok);
  assert.ok((await add(p.v["8T"], "0012345")).ok);
  const { AuditLog } = await import("@/models/AuditLog");
  assert.ok((await AuditLog.countDocuments({ shopId: s.alpha._id, action: "barcode.changed", targetId: p.id })) >= 5);
});

test("a barcode for the whole product asks for the size", async () => {
  const ctx = await s.as("owner");
  const p = await s.product(ctx, "WH-1");
  assert.ok((await reg.addBarcode(ctx, { productId: p.id, variantId: null, code: "96385074", format: null, source: "scan" }, { id: ctx.userId, name: "Test" })).ok);
  const r = await look(ctx, "96385074");
  assert.equal(r.status, "ambiguous");
  assert.equal(r.item, null);
  assert.equal(r.choices.length, 4);
});

test("scanning: every kind of code, and every kind of refusal", async () => {
  const ctx = await s.as("owner");
  const p = await s.product(ctx, "SC-1");
  const v = p.v["8B"];
  const id = String(v._id);
  for (const code of [v.internalBarcode, `SSP1-${id.toUpperCase()}`, v.sku, v.sku.toLowerCase(), ` ${v.internalBarcode}\r\n`]) assert.equal((await look(ctx, code)).item?.variantId, id, code);
  const r = await look(ctx, v.internalBarcode);
  assert.equal(r.item.stock, 10);
  assert.ok(!/purchase|cost|profit|supplier/i.test(JSON.stringify(r)), "no costs");
  assert.equal((await look(ctx, "999999999")).status, "unknown");
  assert.equal((await look(ctx, "https://example.test/r/abc")).status, "invalid");
  assert.equal((await look(ctx, "SSP9-ABC")).status, "invalid");
  assert.equal((await look(ctx, '{"$gt":""}')).status, "unknown");
  assert.equal((await look(ctx, "<img src=x onerror=1>")).status, "unknown");
  await s.ProductVariant.updateOne({ _id: v._id }, { status: "inactive" });
  assert.equal((await look(ctx, v.internalBarcode)).status, "inactive");
  assert.equal((await look(ctx, v.internalBarcode, "count")).status, "ok", "an inactive pair can still be counted");
  await prod.setProductStatus(ctx, p.id, "archived");
  assert.equal((await look(ctx, p.v["7B"].internalBarcode)).status, "archived");
  await prod.setProductStatus(ctx, p.id, "active");
  assert.equal((await look(ctx, p.v["7B"].internalBarcode)).status, "ok", "restored with the same barcode");
});

test("no code of one shop finds anything in another", async () => {
  const mine = await s.as("owner");
  const p = await s.product(mine, "TN-1");
  assert.ok((await reg.addBarcode(mine, { productId: p.id, variantId: String(p.v["7B"]._id), code: "9780201379624", format: null, source: "manual" }, actor)).ok);
  const theirs = await s.as("other");
  for (const code of [`SSP1-${String(p.v["7B"]._id).toUpperCase()}`, "9780201379624", p.v["7B"].sku]) assert.equal((await look(theirs, code)).status, "unknown", code);
  // Both shops may use the same numbers for their own goods.
  const q = await s.product(theirs, "TN-1");
  assert.ok((await reg.addBarcode(theirs, { productId: q.id, variantId: String(q.v["7B"]._id), code: "9780201379624", format: null, source: "manual" }, actor)).ok);
  assert.equal((await look(theirs, "9780201379624")).item.variantId, String(q.v["7B"]._id));
  assert.equal((await reg.addBarcode(theirs, { productId: p.id, variantId: String(p.v["7B"]._id), code: "ABC-12345", format: null, source: "manual" }, actor)).ok, false);
});

test("duplicating copies no barcodes; deleting retires them for good", async () => {
  const ctx = await s.as("owner");
  const p = await s.product(ctx, "DU-1", {}, 0);
  await reg.addBarcode(ctx, { productId: p.id, variantId: String(p.v["7B"]._id), code: "BOX-77-A", format: null, source: "manual" }, actor);
  const r = await prod.duplicateProduct(ctx, p.id, "DU-2", "Copy");
  assert.ok(r.ok, r.message);
  const copy = await s.ProductVariant.find({ productId: r.productId }).lean();
  assert.ok(copy.every((v) => v.internalBarcode && !v.barcode && !p.list.some((x) => x.internalBarcode === v.internalBarcode)));
  assert.ok((await prod.deleteProduct(ctx, p.id)).ok);
  assert.equal((await look(ctx, p.v["7B"].internalBarcode)).status, "retired");
  assert.equal((await look(ctx, "BOX-77-A")).status, "unknown");
  assert.equal((await reg.addBarcode(ctx, { productId: r.productId, variantId: String(copy[0]._id), code: p.v["7B"].internalBarcode, format: null, source: "manual" }, actor)).ok, false, "a retired shop barcode is never used again");
});

test("the size and colour grid moves a number and reports each problem", async () => {
  const ctx = await s.as("owner");
  const p = await s.product(ctx, "GR-1");
  const save = (cells) => reg.saveBarcodeGrid(ctx, p.id, Object.entries(cells).map(([k, code]) => ({ variantId: String(p.v[k]._id), code })), { id: ctx.userId, name: "Test" });
  assert.ok((await save({ "7B": "GRID-0001", "8B": "GRID-0002" })).ok);
  assert.ok((await save({ "7B": "", "7T": "GRID-0001" })).ok);
  assert.equal((await look(ctx, "GRID-0001")).item.variantId, String(p.v["7T"]._id));
  const r = await save({ "8T": "GRID-0002", "7B": "GRID-0003" });
  assert.equal(r.ok, false);
  assert.ok(r.errors[String(p.v["8T"]._id)]);
  assert.equal((await look(ctx, "GRID-0003")).item.variantId, String(p.v["7B"]._id));
});

test("the product form links barcodes and refuses duplicates before saving", async () => {
  const ctx = await s.as("owner");
  const p = await s.product(ctx, "PF-1", { barcodes: [{ size: "7", colour: "Black", code: "PF-BOX-01" }] });
  assert.equal(p.v["7B"].barcode, "PF-BOX-01");
  await assert.rejects(s.product(ctx, "PF-2", { barcodes: [{ size: "7", colour: "Black", code: "PF-BOX-01" }] }), (e) => Object.keys(e.result.fieldErrors ?? {}).some((k) => k.startsWith("barcode:")));
  assert.equal(await s.Product.countDocuments({ articleNumber: "PF-2" }), 0);
});

test("import and export keep barcodes as text", async () => {
  const ctx = await s.as("owner");
  const { importTemplate, runImport, previewImport } = await import("@/lib/inventory/importer");
  const { toCsv } = await import("@/lib/inventory/csv");
  const { header: head, rows: examples } = importTemplate();
  const at = head.indexOf("barcode");
  assert.ok(at >= 0);
  const branch = head.findIndex((h) => /branch/.test(h));
  const rows = examples.map((r, i) => r.map((x, c) => (c === at ? `00099${i}1` : c === branch && x ? "MAIN" : x.replace(/^EXAMPLE/i, "IMP"))));
  const text = toCsv(head, rows);
  const preview = await previewImport(ctx, text, "a.csv");
  assert.deepEqual(preview.errors, []);
  const r = await runImport(ctx, text, "a.csv", "Test");
  assert.ok(r.ok, r.message);
  const first = await look(ctx, "0009901");
  assert.equal(first.status, "ok");
  assert.ok(first.item.internalBarcode);
  const { exportProducts } = await import("@/lib/inventory/exporter");
  const out = await exportProducts(ctx);
  const csv = JSON.stringify(out);
  assert.ok(csv.includes("0009901") && csv.includes(first.item.internalBarcode) && csv.includes("internal_barcode"));
});

test("figures and filters come from the database", async () => {
  const ctx = await s.as("owner");
  const o = await over.barcodeOverview(ctx);
  assert.equal(o.total, o.withBarcode + o.without);
  assert.equal(o.without, 0);
  for (const f of [{}, { have: "none" }, { have: "manufacturer" }, { q: "GRID-0002" }, { q: "GR-1", size: "8", colour: "tan" }, { q: "(.*" }, { status: "all" }, { branch: String(s.second._id) }]) {
    const l = await over.listBarcodeVariants(ctx, f);
    assert.equal((await over.matchingIds(ctx, f, 5000)).length, l.total, JSON.stringify(f));
  }
  assert.equal((await over.listBarcodeVariants(ctx, { q: "GRID-0002" })).total, 1);
  assert.equal((await over.listBarcodeVariants(ctx, { q: "GR-1", size: "8", colour: "tan" })).total, 1);
  assert.equal((await over.listBarcodeVariants(ctx, { branch: String(s.second._id) })).total, 0);
});

test("labels: jobs, limits, history and who may open them", async () => {
  const jobs = await import("@/lib/labels/jobs");
  const { labelJobSchema } = await import("@/lib/labels/validation");
  const { BUILT_IN_TEMPLATES } = await import("@/lib/labels/design");
  const ctx = await s.as("owner");
  const p = await s.product(ctx, "LB-1");
  const t = BUILT_IN_TEMPLATES.find((x) => x.id === "a4-small");
  const input = (over2 = {}) => labelJobSchema.parse({ requestKey: key(), branchId: String(s.main._id), source: { kind: "product", id: p.id }, design: t.design, sheet: t.sheet, start: 3, lines: p.list.map((v, i) => ({ variantId: String(v._id), copies: i + 2 })), ...over2 });
  const stock = await s.Inventory.find({ productId: p.id }).lean();
  const one = input();
  const [a, b] = await Promise.all([jobs.createLabelJob(ctx, one, "Test"), jobs.createLabelJob(ctx, one, "Test")]);
  assert.ok(a.ok && b.ok);
  assert.equal(a.id, b.id, "a double click is one job");
  const job = await jobs.openLabelJob(ctx, a.id, "print");
  assert.deepEqual(job.lines.map((l) => l.copies).sort(), [2, 3, 4, 5]);
  assert.ok(job.lines.every((l) => l.data.pricePaise === 80000 && !("purchasePrice" in l.data)));
  assert.equal((await jobs.createLabelJob(ctx, input({ lines: [{ variantId: String(p.list[0]._id), copies: 1500 }, { variantId: String(p.list[1]._id), copies: 1500 }] }), "Test")).ok, false);
  assert.equal((await jobs.createLabelJob(ctx, input({ start: 400 }), "Test")).ok, false);
  assert.deepEqual((await s.Inventory.find({ productId: p.id }).lean()).map((x) => x.quantity), stock.map((x) => x.quantity), "printing changes no stock");
  assert.ok((await jobs.labelHistory(ctx)).rows.some((r) => r.id === a.id && r.labels === 14));
  const theirs = await s.as("other");
  assert.equal(await jobs.openLabelJob(theirs, a.id, "pdf"), null);
  assert.equal((await jobs.createLabelJob(theirs, input(), "Test")).ok, false);
});
