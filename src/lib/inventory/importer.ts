import "server-only";
import { canonicalKey, codeProblem, detectFormat, typingProblem, writtenForms } from "@/lib/barcodes/codes";
import { setMainBarcode } from "@/lib/barcodes/registry";
import { createHash } from "node:crypto";
import { Types } from "mongoose";
import { audit } from "@/lib/rbac/audit";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { Branch } from "@/models/Branch";
import { Barcode } from "@/models/Barcode";
import { Brand } from "@/models/Brand";
import { Category } from "@/models/Category";
import { ImportBatch, type ImportBatchDoc } from "@/models/ImportBatch";
import { Product, type ProductDoc } from "@/models/Product";
import { ProductVariant } from "@/models/ProductVariant";
import { searchTextOf } from "./catalog";
import { GENDERS, GST_RATES, IMPORT_MAX_BYTES, IMPORT_MAX_ROWS, MAX_QUANTITY, SIZE_SYSTEMS, buildSku, normalizeKey, rupeesToPaise } from "./constants";
import { IMPORT_COLUMNS, REQUIRED_COLUMNS, parseCsv, type ImportColumn } from "./csv";
import { applyStock, setLowStockThreshold, type StockLineInput } from "./engine";
import { createVariants } from "./products";

/**
 * CSV import of products, variants and opening stock per branch.
 *
 * preview() validates the whole file against the shop's data and changes
 * nothing. run() validates again and refuses a file with any error, so an
 * import is never half-applied because of a bad row. The file's hash makes
 * the import idempotent: running the same file again finishes an
 * interrupted import or reports that it is already done, and never adds
 * stock twice.
 */

export type ImportIssue = { row: number; column: ImportColumn | ""; message: string };

export type ImportPreview = {
  ok: boolean;
  fileName: string;
  hash: string;
  rowCount: number;
  products: { articleNumber: string; name: string; variants: number; pairs: number; branches: string[] }[];
  errors: ImportIssue[];
  warnings: string[];
  newBrands: string[];
  newCategories: string[];
  totals: { products: number; variants: number; pairs: number };
  alreadyImported: { at: string; summary: ImportBatchDoc["summary"] } | null;
};

type Row = Record<ImportColumn, string> & { _row: number };

type Group = {
  key: string;
  articleNumber: string;
  rows: Row[];
  product: {
    name: string;
    brand: string;
    category: string;
    subcategory: string;
    gender: string;
    material: string;
    description: string;
    purchasePrice: number;
    mrp: number;
    sellingPrice: number;
    gstRate: number;
    hsnCode: string;
    sizeSystem: string;
    lowStockThreshold: number;
  };
  variants: Map<string, { size: string; colour: string; hex: string; barcode: string }>;
  stock: { variantKey: string; branchId: string; branchName: string; quantity: number; threshold: number | null }[];
};

type Parsed = { hash: string; groups: Group[]; errors: ImportIssue[]; warnings: string[]; rowCount: number; newBrands: string[]; newCategories: string[] };

const MAX_ERRORS = 200;

export function hashFile(text: string) {
  return createHash("sha256").update(text.replace(/\r\n/g, "\n").trim()).digest("hex");
}

export async function readImportFile(file: unknown): Promise<{ ok: true; text: string; name: string } | { ok: false; message: string }> {
  if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choose a CSV file to import." };
  if (file.size > IMPORT_MAX_BYTES) return { ok: false, message: "The file is larger than 2 MB. Split it into smaller files." };
  if (!/\.csv$/i.test(file.name)) return { ok: false, message: "Use a .csv file (in Excel or Google Sheets: File, Download, CSV)." };
  const bytes = Buffer.from(await file.arrayBuffer());
  const text = bytes.toString("utf8");
  if (text.includes("\u0000")) return { ok: false, message: "This file is not a text CSV file." };
  return { ok: true, text, name: file.name.slice(0, 120) };
}

async function parse(ctx: WorkspaceContext, text: string, batchId: Types.ObjectId | null): Promise<Parsed> {
  const hash = hashFile(text);
  const errors: ImportIssue[] = [];
  const warnings: string[] = [];
  const add = (row: number, column: ImportColumn | "", message: string) => {
    if (errors.length < MAX_ERRORS) errors.push({ row, column, message });
  };

  const table = parseCsv(text);
  if (table.length < 2) return { hash, groups: [], errors: [{ row: 1, column: "", message: "The file has no product rows below the header." }], warnings, rowCount: 0, newBrands: [], newCategories: [] };
  const header = table[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const missing = REQUIRED_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length) return { hash, groups: [], errors: [{ row: 1, column: "", message: `Missing columns: ${missing.join(", ")}. Start from the template.` }], warnings, rowCount: 0, newBrands: [], newCategories: [] };
  const unknown = header.filter((h) => h && !(IMPORT_COLUMNS as readonly string[]).includes(h));
  if (unknown.length) warnings.push(`These columns are not used and will be ignored: ${unknown.join(", ")}.`);
  if (table.length - 1 > IMPORT_MAX_ROWS) return { hash, groups: [], errors: [{ row: 1, column: "", message: `The file has more than ${IMPORT_MAX_ROWS} rows. Split it into smaller files.` }], warnings, rowCount: table.length - 1, newBrands: [], newCategories: [] };

  const rows: Row[] = table.slice(1).map((cells, i) => {
    const r = { _row: i + 2 } as Row;
    for (const col of IMPORT_COLUMNS) {
      const at = header.indexOf(col);
      r[col] = at === -1 ? "" : (cells[at] ?? "").trim();
    }
    return r;
  });

  // Shop data the rows refer to.
  const [branches, brands, categories, products] = await Promise.all([
    Branch.find({ shopId: ctx.shop.id, status: "active" }).select("name code isMain").lean(),
    Brand.find({ shopId: ctx.shop.id }).select("name key status").lean(),
    Category.find({ shopId: ctx.shop.id }).select("name key parentId status").lean(),
    Product.find({ shopId: ctx.shop.id, articleKey: { $in: [...new Set(rows.map((r) => normalizeKey(r.article_number)))] } })
      .select("articleKey importBatchId")
      .lean(),
  ]);
  const branchByCode = new Map(branches.map((b) => [b.code.toUpperCase(), b]));
  const onlyBranch = branches.length === 1 ? branches[0] : null;
  const brandKeys = new Map(brands.map((b) => [b.key, b]));
  const topCats = new Map(categories.filter((c) => !c.parentId).map((c) => [c.key, c]));
  const existingArticles = new Map(products.map((p) => [p.articleKey, p]));
  const newBrands = new Set<string>();
  const newCategories = new Set<string>();

  const groups = new Map<string, Group>();
  const barcodes = new Map<string, { row: number; code: string }>();
  const genders = GENDERS.map((g) => g.value as string);
  const systems = SIZE_SYSTEMS.map((s) => s.value as string);

  for (const r of rows) {
    const n = r._row;
    if (/^EXAMPLE/i.test(r.article_number)) {
      add(n, "article_number", "This is an example row from the template. Delete it before importing.");
      continue;
    }
    for (const col of REQUIRED_COLUMNS) if (!r[col]) add(n, col, `${col.replace(/_/g, " ")} is required.`);
    if (!r.article_number || !r.size || !r.colour) continue;
    if (!/^[A-Za-z0-9][A-Za-z0-9 ./_-]{0,39}$/.test(r.article_number)) add(n, "article_number", "Use up to 40 letters, numbers, spaces and . / _ - only.");
    const key = normalizeKey(r.article_number);
    const existing = existingArticles.get(key);
    if (existing && !(batchId && existing.importBatchId && String(existing.importBatchId) === String(batchId))) {
      add(n, "article_number", `Article ${r.article_number} already exists in your products. Remove this row, or change the article number.`);
      continue;
    }

    const gender = r.gender.toLowerCase();
    if (r.gender && !genders.includes(gender)) add(n, "gender", "Use men, women, kids or unisex.");
    const sizeSystem = r.size_system.toLowerCase();
    if (r.size_system && !systems.includes(sizeSystem)) add(n, "size_system", "Use uk, eu, us, kids, custom or free.");
    const purchase = rupeesToPaise(r.purchase_price);
    const mrp = rupeesToPaise(r.mrp);
    const selling = rupeesToPaise(r.selling_price);
    if (r.purchase_price && purchase === null) add(n, "purchase_price", "Use an amount in rupees, like 450 or 450.50.");
    if (r.mrp && mrp === null) add(n, "mrp", "Use an amount in rupees, like 999.");
    if (r.selling_price && selling === null) add(n, "selling_price", "Use an amount in rupees, like 899.");
    if (mrp !== null && selling !== null && selling > mrp) add(n, "selling_price", "The selling price cannot be more than the MRP.");
    const gst = Number(r.gst_rate.replace(/%$/, ""));
    if (r.gst_rate && !(GST_RATES as readonly number[]).includes(gst)) add(n, "gst_rate", `Use one of ${GST_RATES.join(", ")}.`);
    if (r.hsn_code && !/^(\d{4}|\d{6}|\d{8})$/.test(r.hsn_code)) add(n, "hsn_code", "HSN codes have 4, 6 or 8 digits.");
    if (r.colour.length > 30) add(n, "colour", "Colour names can be up to 30 characters.");
    if (r.size.length > 12) add(n, "size", "Sizes can be up to 12 characters.");
    if (r.colour_hex && !/^#[0-9a-fA-F]{6}$/.test(r.colour_hex)) add(n, "colour_hex", "Use a colour like #1a2b3c, or leave it empty.");
    const barcodeProblem = r.barcode ? codeProblem(r.barcode, detectFormat(r.barcode)) : null;
    if (barcodeProblem) add(n, "barcode", barcodeProblem);
    else if (r.barcode && typingProblem(r.barcode)) warnings.push(`Row ${n}: the last digit of barcode ${r.barcode} does not match the others. Check it against the box.`);
    if (r.product_name.length > 120) add(n, "product_name", "Product names can be up to 120 characters.");

    const qty = r.opening_stock ? Number(r.opening_stock) : 0;
    if (r.opening_stock && (!Number.isInteger(qty) || qty < 0 || qty > MAX_QUANTITY)) add(n, "opening_stock", "Use a whole number of pairs, 0 or more.");
    const threshold = r.low_stock_threshold ? Number(r.low_stock_threshold) : null;
    if (r.low_stock_threshold && (threshold === null || !Number.isInteger(threshold) || threshold < 0 || threshold > 1000)) add(n, "low_stock_threshold", "Use a whole number from 0 to 1000.");

    let branch = r.branch_code ? branchByCode.get(r.branch_code.toUpperCase()) : undefined;
    if (r.branch_code && !branch) add(n, "branch_code", `No active branch has the code ${r.branch_code}. Branch codes are shown on the Branches page.`);
    if (!r.branch_code && qty > 0) {
      if (onlyBranch) branch = onlyBranch;
      else add(n, "branch_code", "Enter the branch code where this stock is.");
    }

    if (r.brand && !brandKeys.has(normalizeKey(r.brand))) newBrands.add(r.brand);
    if (r.brand && brandKeys.get(normalizeKey(r.brand))?.status === "archived") add(n, "brand", `${r.brand} is archived. Restore it first.`);
    if (r.category && !topCats.has(normalizeKey(r.category))) newCategories.add(r.category);
    if (r.subcategory && !r.category) add(n, "subcategory", "Give the category of this subcategory.");
    if (r.subcategory && r.category) {
      const parent = topCats.get(normalizeKey(r.category));
      const sub = parent && categories.find((c) => c.parentId && String(c.parentId) === String(parent._id) && c.key === normalizeKey(r.subcategory));
      if (!sub) newCategories.add(`${r.category} / ${r.subcategory}`);
    }

    let g = groups.get(key);
    if (!g) {
      g = {
        key,
        articleNumber: r.article_number,
        rows: [],
        product: {
          name: r.product_name,
          brand: r.brand,
          category: r.category,
          subcategory: r.subcategory,
          gender,
          material: r.material.slice(0, 80),
          description: r.description.slice(0, 2000),
          purchasePrice: purchase ?? 0,
          mrp: mrp ?? 0,
          sellingPrice: selling ?? 0,
          gstRate: gst,
          hsnCode: r.hsn_code,
          sizeSystem,
          lowStockThreshold: threshold ?? 2,
        },
        variants: new Map(),
        stock: [],
      };
      groups.set(key, g);
    } else {
      // Product-level columns must agree across the rows of one article.
      const first = g.rows[0];
      for (const col of ["product_name", "brand", "category", "subcategory", "gender", "purchase_price", "mrp", "selling_price", "gst_rate", "hsn_code", "size_system"] as const) {
        if (r[col] && first[col] && r[col].toLowerCase() !== first[col].toLowerCase()) add(n, col, `Differs from row ${first._row} for the same article (${first[col]}). One article has one value.`);
      }
    }
    g.rows.push(r);
    const vKey = `${normalizeKey(r.size)}|${normalizeKey(r.colour)}`;
    const known = g.variants.get(vKey);
    if (!known) g.variants.set(vKey, { size: r.size, colour: r.colour, hex: r.colour_hex, barcode: r.barcode });
    else if (r.barcode && known.barcode && known.barcode !== r.barcode) add(n, "barcode", "The same size and colour has two different barcodes.");
    else if (r.barcode && !known.barcode) known.barcode = r.barcode;
    if (r.barcode) {
      // Compared as the number it stands for, so a UPC-A and its EAN-13 spelling count as the same barcode.
      const barcodeKey = canonicalKey(r.barcode);
      const seen = barcodes.get(barcodeKey)?.row;
      if (seen !== undefined && !(known && known.barcode === r.barcode)) add(n, "barcode", `Barcode also used on row ${seen}.`);
      else barcodes.set(barcodeKey, { row: n, code: r.barcode });
    }
    if (branch) {
      if (g.stock.some((s) => s.variantKey === vKey && s.branchId === String(branch._id))) add(n, "", `Size ${r.size} ${r.colour} at ${branch.code} appears twice. Combine the quantities in one row.`);
      else g.stock.push({ variantKey: vKey, branchId: String(branch._id), branchName: branch.name, quantity: qty, threshold });
    }
  }

  // Barcodes already used in the shop.
  if (barcodes.size) {
    const ours = batchId ? new Set((await Product.find({ shopId: ctx.shop.id, importBatchId: batchId }).select("_id").lean()).map((p) => String(p._id))) : new Set<string>();
    const [typed, registered, skus] = await Promise.all([
      ProductVariant.find({ shopId: ctx.shop.id, barcode: { $in: [...barcodes.keys()].flatMap(writtenForms) } }).select("barcode productId").lean(),
      Barcode.find({ shopId: ctx.shop.id, key: { $in: [...barcodes.keys()] } }).select("key productId").lean(),
      ProductVariant.find({ shopId: ctx.shop.id, sku: { $in: [...barcodes.values()].map((b) => b.code.toUpperCase()) } }).select("sku productId").lean(),
    ]);
    const used = new Set([
      ...typed.filter((t) => !ours.has(String(t.productId))).map((t) => canonicalKey(t.barcode ?? "")),
      ...registered.filter((t) => !ours.has(String(t.productId))).map((t) => t.key),
    ]);
    const usedSkus = new Set(skus.map((s) => s.sku));
    for (const [key, { row, code }] of barcodes) {
      if (used.has(key)) add(row, "barcode", `Barcode ${code} is already used by another product in your shop.`);
      else if (usedSkus.has(code.toUpperCase())) add(row, "barcode", `${code} is the SKU of another item in your shop.`);
    }
  }

  // SKUs that will need a suffix because two colours share a short code.
  for (const g of groups.values()) {
    const skus = new Map<string, string>();
    for (const v of g.variants.values()) {
      const sku = buildSku(g.articleNumber, v.colour, v.size);
      const other = skus.get(sku);
      if (other && other !== v.colour) warnings.push(`${g.articleNumber}: ${other} and ${v.colour} share the SKU code ${sku}; the second gets a number added (${sku}-2).`);
      skus.set(sku, v.colour);
    }
  }

  return { hash, groups: [...groups.values()], errors, warnings, rowCount: rows.length, newBrands: [...newBrands], newCategories: [...newCategories] };
}

export async function previewImport(ctx: WorkspaceContext, text: string, fileName: string): Promise<ImportPreview> {
  const hash = hashFile(text);
  const done = await ImportBatch.findOne({ shopId: ctx.shop.id, fileHash: hash, status: "completed" }).lean();
  const pending = done ? null : await ImportBatch.findOne({ shopId: ctx.shop.id, fileHash: hash, status: "pending" }).select("_id").lean();
  const p = done
    ? { hash, groups: [], errors: [], warnings: [], rowCount: done.rowCount, newBrands: [], newCategories: [] }
    : await parse(ctx, text, pending?._id ?? null);
  const products = p.groups.map((g) => ({
    articleNumber: g.articleNumber,
    name: g.product.name,
    variants: g.variants.size,
    pairs: g.stock.reduce((s, x) => s + x.quantity, 0),
    branches: [...new Set(g.stock.filter((s) => s.quantity > 0).map((s) => s.branchName))],
  }));
  return {
    ok: !done && p.errors.length === 0 && p.groups.length > 0,
    fileName,
    hash,
    rowCount: p.rowCount,
    products: products.slice(0, 300),
    errors: p.errors,
    warnings: p.warnings,
    newBrands: p.newBrands,
    newCategories: p.newCategories,
    totals: { products: products.length, variants: products.reduce((s, x) => s + x.variants, 0), pairs: products.reduce((s, x) => s + x.pairs, 0) },
    alreadyImported: done ? { at: (done.completedAt ?? done.createdAt).toISOString(), summary: done.summary } : null,
  };
}

export type ImportResult = { ok: true; message: string; summary: ImportBatchDoc["summary"]; already: boolean } | { ok: false; message: string; errors?: ImportIssue[] };

export async function runImport(ctx: WorkspaceContext, text: string, fileName: string, actorName: string): Promise<ImportResult> {
  const hash = hashFile(text);
  let batch = (await ImportBatch.findOne({ shopId: ctx.shop.id, fileHash: hash }).lean()) as ImportBatchDoc | null;
  if (batch?.status === "completed") {
    return { ok: true, already: true, summary: batch.summary, message: `This file was already imported on ${batch.completedAt?.toLocaleDateString("en-IN") ?? "an earlier date"}. Nothing was added again.` };
  }

  const parsed = await parse(ctx, text, batch?._id ?? null);
  if (parsed.errors.length) return { ok: false, message: "Fix the errors in the file and import it again. Nothing was imported.", errors: parsed.errors };
  if (parsed.groups.length === 0) return { ok: false, message: "The file has no products to import." };

  if (!batch) {
    try {
      batch = (await ImportBatch.create({ shopId: ctx.shop.id, fileHash: hash, fileName, rowCount: parsed.rowCount, createdBy: new Types.ObjectId(ctx.userId) })).toObject() as ImportBatchDoc;
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      return { ok: false, message: "This file is already being imported. Refresh in a moment to see the result." };
    }
  }
  const batchId = batch!._id;
  const summary = { productsCreated: 0, variantsCreated: 0, pairsAdded: 0, brandsCreated: 0, categoriesCreated: 0 };

  // Brands and categories the file names, created if missing (idempotent upserts).
  const brandIds = new Map<string, Types.ObjectId>();
  const catIds = new Map<string, Types.ObjectId>();
  const ensure = async (model: "brand" | "category", name: string, parentId: Types.ObjectId | null = null) => {
    const key = normalizeKey(name);
    const res =
      model === "brand"
        ? await Brand.findOneAndUpdate({ shopId: ctx.shop.id, key }, { $setOnInsert: { name, status: "active" } }, { upsert: true, returnDocument: "after", includeResultMetadata: true })
        : await Category.findOneAndUpdate({ shopId: ctx.shop.id, parentId, key }, { $setOnInsert: { name, status: "active" } }, { upsert: true, returnDocument: "after", includeResultMetadata: true });
    if (res.lastErrorObject && !res.lastErrorObject.updatedExisting) summary[model === "brand" ? "brandsCreated" : "categoriesCreated"] += 1;
    return res.value!._id as Types.ObjectId;
  };
  for (const g of parsed.groups) {
    const p = g.product;
    if (p.brand && !brandIds.has(normalizeKey(p.brand))) brandIds.set(normalizeKey(p.brand), await ensure("brand", p.brand));
    if (p.category) {
      const ck = normalizeKey(p.category);
      if (!catIds.has(ck)) catIds.set(ck, await ensure("category", p.category));
      if (p.subcategory) {
        const sk = `${ck}/${normalizeKey(p.subcategory)}`;
        if (!catIds.has(sk)) catIds.set(sk, await ensure("category", p.subcategory, catIds.get(ck)!));
      }
    }
  }

  const userId = new Types.ObjectId(ctx.userId);
  const notes: string[] = [];
  for (const g of parsed.groups) {
    const p = g.product;
    let product = (await Product.findOne({ shopId: ctx.shop.id, articleKey: g.key, importBatchId: batchId }).lean()) as ProductDoc | null;
    if (!product) {
      const brandId = p.brand ? brandIds.get(normalizeKey(p.brand))! : null;
      const categoryId = p.category ? catIds.get(normalizeKey(p.category))! : null;
      const subcategoryId = p.subcategory && p.category ? catIds.get(`${normalizeKey(p.category)}/${normalizeKey(p.subcategory)}`)! : null;
      const sizes = [...new Set([...g.variants.values()].map((v) => v.size))];
      const colours = [...new Map([...g.variants.values()].map((v) => [normalizeKey(v.colour), { name: v.colour, hex: v.hex }])).values()];
      product = (
        await Product.create({
          shopId: ctx.shop.id,
          name: p.name,
          articleNumber: g.articleNumber,
          articleKey: g.key,
          brandId,
          categoryId,
          subcategoryId,
          gender: p.gender as ProductDoc["gender"],
          description: p.description,
          material: p.material,
          images: [],
          purchasePrice: p.purchasePrice,
          mrp: p.mrp,
          sellingPrice: p.sellingPrice,
          gstRate: p.gstRate as ProductDoc["gstRate"],
          hsnCode: p.hsnCode,
          sizeSystem: p.sizeSystem as ProductDoc["sizeSystem"],
          sizes,
          colours,
          lowStockThreshold: p.lowStockThreshold,
          status: "active",
          searchText: searchTextOf(p.name, g.articleNumber, p.brand, p.material),
          importBatchId: batchId,
          createdBy: userId,
          updatedBy: userId,
        })
      ).toObject() as ProductDoc;
      summary.productsCreated += 1;
    }

    // Variants: create the ones not there yet (a resumed import keeps what it made).
    const have = await ProductVariant.find({ shopId: ctx.shop.id, productId: product._id }).lean();
    const haveKeys = new Set(have.map((v) => `${v.sizeKey}|${v.colourKey}`));
    const missing = [...g.variants].filter(([k]) => !haveKeys.has(k)).map(([, v]) => ({ size: v.size, colour: v.colour, hex: v.hex }));
    const created = await createVariants(ctx.shop.id, product._id, g.articleNumber, missing);
    summary.variantsCreated += created.length;
    const all = [...have, ...created];
    const byKey = new Map(all.map((v) => [`${v.sizeKey}|${v.colourKey}`, v]));
    for (const [k, v] of g.variants) {
      const variant = byKey.get(k);
      if (!variant || !v.barcode || variant.barcode === v.barcode) continue;
      const linked = await setMainBarcode({ shopId: ctx.shop.id, productId: product._id, variantId: variant._id }, v.barcode, { id: ctx.userId, name: actorName }, "import");
      // Taken since the file was checked: the product is imported, and the barcode is left for a person to sort out.
      if (!linked.ok) notes.push(linked.message);
    }

    const lines: StockLineInput[] = [];
    for (const s of g.stock) {
      const variant = byKey.get(s.variantKey)!;
      if (s.quantity > 0) {
        lines.push({
          branchId: new Types.ObjectId(s.branchId),
          variantId: variant._id,
          productId: product._id,
          type: "opening",
          delta: s.quantity,
          lowStockThreshold: s.threshold ?? p.lowStockThreshold,
          snapshot: { productName: p.name, articleNumber: g.articleNumber, sku: variant.sku, size: variant.size, colour: variant.colour, branchName: s.branchName },
        });
      } else if (s.threshold !== null) {
        await setLowStockThreshold({ shopId: ctx.shop.id, branchId: new Types.ObjectId(s.branchId), variantId: variant._id, productId: product._id, threshold: s.threshold });
      }
    }
    if (lines.length) {
      const result = await applyStock({
        shopId: ctx.shop.id,
        key: `import:${batchId}:${g.key}`,
        kind: "import",
        lines,
        reason: `Opening stock imported from ${fileName}`,
        reference: fileName.slice(0, 60),
        actor: { id: ctx.userId, name: actorName },
      });
      if (!result.ok) {
        return { ok: false, message: `Stock for ${g.articleNumber} could not be added: ${result.message} Products imported so far are kept; import the same file again to finish.` };
      }
      if (!result.replayed) summary.pairsAdded += lines.reduce((s, l) => s + l.delta, 0);
    }
  }

  const before = await ImportBatch.findOneAndUpdate(
    { _id: batchId, status: "pending" },
    { $set: { status: "completed", completedAt: new Date() }, $inc: Object.fromEntries(Object.entries(summary).map(([k, v]) => [`summary.${k}`, v])) },
    { returnDocument: "after" },
  ).lean();
  const final = before?.summary ?? summary;
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "stock.imported", targetType: "stock", targetId: String(batchId), targetLabel: fileName, details: { products: final.productsCreated, pairs: final.pairsAdded } });
  return {
    ok: true,
    already: false,
    summary: final,
    message: `Imported ${final.productsCreated} ${final.productsCreated === 1 ? "product" : "products"} with ${final.variantsCreated} sizes and colours, and ${final.pairsAdded} pairs of opening stock.${notes.length ? ` ${notes.length} ${notes.length === 1 ? "barcode was" : "barcodes were"} not linked: ${notes[0]}` : ""}`,
  };
}

/** The template: the header row and two example rows that the importer refuses until they are replaced. */
export function importTemplate() {
  const header = [...IMPORT_COLUMNS];
  const example = (size: string, colour: string, hex: string, qty: string) => [
    "EXAMPLE-1001",
    "Example men's casual sandal (delete this row)",
    "Your brand",
    "Sandals",
    "",
    "men",
    "PU leather",
    "",
    "450",
    "999",
    "899",
    "5",
    "6402",
    "uk",
    size,
    colour,
    hex,
    "",
    "MAIN",
    qty,
    "2",
  ];
  return { header, rows: [example("7", "Black", "#111111", "8"), example("8", "Black", "#111111", "10")] };
}
