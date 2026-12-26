import assert from "node:assert/strict";
import test from "node:test";
const c = await import("@/lib/barcodes/codes");
const { code128, code128Values, QUIET } = await import("@/lib/barcodes/code128");
const d = await import("@/lib/labels/design");
const { layoutLabel, placeLabel } = await import("@/lib/labels/layout");
const { labelDocument } = await import("@/lib/labels/html");

test("check digits of real published examples", () => {
  assert.equal(c.codeProblem("4006381333931", "ean13"), null);
  assert.equal(c.codeProblem("036000291452", "upca"), null);
  assert.equal(c.codeProblem("96385074", "ean8"), null);
  assert.ok(c.codeProblem("4006381333932", "ean13"));
  assert.ok(c.codeProblem("036000291453", "upca"));
});

test("UPC-E expands to its UPC-A", () => assert.equal(c.canonicalKey("04252614", "upce"), c.canonicalKey("042100005264", "upca")));

test("the same number as UPC-A and EAN-13 is one code", () => {
  assert.equal(c.canonicalKey("036000291452"), c.canonicalKey("0036000291452"));
  assert.ok(c.lookupKeys("036000291452").includes(c.canonicalKey("0036000291452")));
});

test("leading zeros are kept", () => {
  assert.equal(c.cleanScan("000123"), "000123");
  assert.notEqual(c.canonicalKey("000123"), c.canonicalKey("123"));
});

test("internal barcodes start at 100001 and move aside when a number is taken", () => {
  assert.equal(c.internalBarcode(1), "100001");
  assert.equal(new Set([0, 1, 2, 3].map((a) => c.internalBarcode(1, a))).size, 4);
});

test("product QR codes hold only a versioned reference", () => {
  const id = "65f0c0ffee65f0c0ffee65f0";
  assert.equal(c.productQr(id), "SSP1-65F0C0FFEE65F0C0FFEE65F0");
  assert.deepEqual(c.readQr(c.productQr(id)), { kind: "product", variantId: id });
  assert.equal(c.readQr("SSP2-65F0")?.kind, "bad-product");
  assert.equal(c.readQr("SSP1-nothex")?.kind, "bad-product");
  assert.equal(c.readQr("https://evil.example/x")?.kind, "link");
  assert.equal(c.readQr("100001"), null);
});

test("Code 128 checksum and width", () => {
  for (const text of ["100001", "0012345", "BX-7-BLK", "9"]) {
    const v = code128Values(text);
    const sum = v.slice(0, -2).reduce((s, x, i) => s + x * Math.max(1, i), 0) % 103;
    assert.equal(v.at(-2), sum, text);
    assert.equal(v.at(-1), 106);
    assert.equal(code128(text).width, (v.length - 1) * 11 + 13);
  }
});

const data = { shopName: "Test Shop", productName: "A very long product name that cannot fit on one small label whatever the size", articleNumber: "AB-1001", brand: "Brand", sku: "AB-1001-BLK-8", size: "8", sizeSystem: "uk", colour: "Black", mrpPaise: 99900, pricePaise: 89900, barcode: "100001", qr: "SSP1-65F0C0FFEE65F0C0FFEE65F0" };

test("every built-in design fits, keeps quiet zones and prints whole dots", () => {
  for (const t of d.BUILT_IN_TEMPLATES) {
    const l = layoutLabel(t.design, t.sheet, data);
    assert.equal(l.problem, null, t.id);
    for (const m of l.marks) {
      if (m.t === "text") assert.ok(m.y <= t.design.height && m.x >= 0 && m.x <= t.design.width, t.id);
      if (m.role !== "bars") continue;
      const w = code128(data.barcode).width * m.sx;
      assert.ok(m.x >= QUIET * m.sx - 0.01 && m.x + w <= t.design.width - QUIET * m.sx + 0.01, `${t.id} quiet zone`);
      if (t.sheet.paper === "thermal") {
        const dots = (m.sx * t.sheet.dpi) / 25.4;
        assert.ok(Math.abs(dots - Math.round(dots)) < 0.01, `${t.id} dots`);
      }
    }
  }
});

test("a label too small to scan is refused", () => {
  const base = d.BUILT_IN_TEMPLATES[1];
  assert.ok(layoutLabel({ ...base.design, width: 20, height: 10 }, base.sheet, { ...data, barcode: "ABCDEFGH-12345678" }).problem);
});

test("A4 places, starting position and page count", () => {
  const t = d.BUILT_IN_TEMPLATES.find((x) => x.id === "a4-small");
  const cells = t.sheet.columns * t.sheet.rows;
  assert.equal(d.sheetProblem(t.design, t.sheet), null);
  assert.ok(d.sheetProblem(t.design, { ...t.sheet, columns: 9 }));
  assert.deepEqual([placeLabel(0, t.design, t.sheet, 1).page, placeLabel(cells, t.design, t.sheet, 1).page, placeLabel(0, t.design, t.sheet, cells).page, placeLabel(1, t.design, t.sheet, cells).page], [0, 1, 0, 1]);
  assert.equal(d.pagesFor(cells, t.sheet, 1), 1);
  assert.equal(d.pagesFor(cells, t.sheet, 2), 2);
  const html = labelDocument({ title: "t", design: t.design, sheet: t.sheet, start: 2, logoUrl: null, lines: [{ copies: cells, data }] }, { nonce: "n" });
  assert.equal(html.match(/<div class="p">/g).length, 2);
  assert.equal(html.match(/<use /g).length, cells);
});

test("text on labels cannot become markup", () => {
  const t = d.BUILT_IN_TEMPLATES[2];
  const html = labelDocument({ title: "t", design: t.design, sheet: t.sheet, start: 1, logoUrl: null, lines: [{ copies: 1, data: { ...data, productName: "<script>alert(1)</script>" } }] }, { nonce: "n" });
  assert.ok(!html.includes("<script>alert"));
});
