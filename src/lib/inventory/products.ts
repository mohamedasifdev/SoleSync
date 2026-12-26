import "server-only";
import { Types } from "mongoose";
import { canonicalKey, lookupKeys, readQr } from "@/lib/barcodes/codes";
import { cancelReservation, checkMany, releaseBarcodes, reserveForNew, setMainBarcode } from "@/lib/barcodes/registry";
import { audit } from "@/lib/rbac/audit";
import type { WorkspaceContext } from "@/lib/rbac/context";
import type { Outcome } from "@/lib/rbac/team";
import { Barcode } from "@/models/Barcode";
import { Brand } from "@/models/Brand";
import { Category } from "@/models/Category";
import { nextNumbers } from "@/models/Counter";
import { Inventory } from "@/models/Inventory";
import { Product, type ProductDoc } from "@/models/Product";
import { ProductVariant, type VariantDoc } from "@/models/ProductVariant";
import { StockMovement } from "@/models/StockMovement";
import { purchasedVariantIds } from "@/models/Purchasing";
import { soldVariantIds } from "@/models/Sales";
import { searchTextOf } from "./catalog";
import { PAGE_SIZE, buildSku, compareSizes, normalizeKey, stockState, type Gender, type ProductStatus } from "./constants";
import { applyStock, type StockLineInput } from "./engine";
import { markAttached, releaseImages, resolveImages, type ProductImage } from "./media";
import { adjustableBranch, canSeeCosts, stockScope, type StockScope } from "./scope";
import type { ProductInput, VariantUpdateInput } from "./validation";

/**
 * Products and their variants. Every query is pinned to the caller's shop;
 * stock figures to the branches they may see. Purchase prices are removed
 * from everything returned to members without inventory.costs, so they
 * never reach the browser of a manager or cashier.
 */

const oid = (id: string) => new Types.ObjectId(id);
const isDuplicate = (e: unknown) => (e as { code?: number })?.code === 11000;
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export type ProductOutcome = Outcome & { productId?: string; fieldErrors?: Record<string, string> };

// ---------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------

export type ProductListParams = {
  q?: string;
  category?: string;
  brand?: string;
  gender?: string;
  status?: string;
  stock?: string;
  sort?: string;
  page?: number;
  branch?: string;
};

export type ProductRow = {
  id: string;
  name: string;
  articleNumber: string;
  brand: string;
  category: string;
  gender: Gender;
  status: ProductStatus;
  mrp: number;
  sellingPrice: number;
  /** null when the member may not see costs. */
  purchasePrice: number | null;
  image: string | null;
  sizeSystem: string;
  sizes: string[];
  colours: { name: string; hex: string }[];
  variantCount: number;
  stock: { total: number; lowSizes: number; outSizes: number };
};

export const SORTS = {
  updated: { label: "Last updated", sort: { updatedAt: -1 } },
  newest: { label: "Newest first", sort: { createdAt: -1 } },
  name: { label: "Name (A–Z)", sort: { name: 1 } },
  article: { label: "Article number", sort: { articleKey: 1 } },
  "price-asc": { label: "Price: low to high", sort: { sellingPrice: 1 } },
  "price-desc": { label: "Price: high to low", sort: { sellingPrice: -1 } },
} as const;

/** Products a typed or scanned code belongs to: any barcode of theirs, or a product QR code. */
export async function productsByBarcode(shopId: Types.ObjectId, text: string): Promise<Types.ObjectId[]> {
  const qr = readQr(text);
  if (qr?.kind === "product") return (await ProductVariant.find({ shopId, _id: oid(qr.variantId) }).select("productId").lean()).map((v) => v.productId);
  if (qr) return [];
  return (await Barcode.find({ shopId, key: { $in: lookupKeys(text) }, status: "active" }).select("productId").lean()).map((b) => b.productId);
}

/** Stock in scope, per variant: total pairs, and how many branch rows are low. */
async function variantStock(shopId: Types.ObjectId, scope: StockScope, match: Record<string, unknown>) {
  const rows = await Inventory.aggregate<{ _id: Types.ObjectId; productId: Types.ObjectId; total: number; low: number }>([
    { $match: { shopId, branchId: { $in: scope.branchIds }, ...match } },
    {
      $group: {
        _id: "$variantId",
        productId: { $first: "$productId" },
        total: { $sum: "$quantity" },
        low: { $sum: { $cond: [{ $and: [{ $gt: ["$quantity", 0] }, { $lte: ["$quantity", "$lowStockThreshold"] }] }, 1, 0] } },
      },
    },
  ]);
  return rows;
}

export async function listProducts(ctx: WorkspaceContext, params: ProductListParams) {
  const scope = stockScope(ctx, params.branch);
  const shopId = ctx.shop.id;
  const filter: Record<string, unknown> = { shopId };
  const status = params.status ?? "current";
  if (status === "current") filter.status = { $ne: "archived" };
  else if (["active", "inactive", "archived"].includes(status)) filter.status = status;
  if (params.gender && ["men", "women", "kids", "unisex"].includes(params.gender)) filter.gender = params.gender;
  if (params.brand && Types.ObjectId.isValid(params.brand)) filter.brandId = oid(params.brand);
  if (params.category && Types.ObjectId.isValid(params.category)) filter.$or = [{ categoryId: oid(params.category) }, { subcategoryId: oid(params.category) }];

  const and: Record<string, unknown>[] = [];
  const q = params.q?.trim().slice(0, 60);
  if (q) {
    const rx = new RegExp(escapeRegex(q.toLowerCase()), "i");
    const [byCode, byBarcode] = await Promise.all([
      ProductVariant.find({ shopId, $or: [{ sku: new RegExp(`^${escapeRegex(q.toUpperCase())}`) }, { barcode: q }, ...(/^\d{1,9}$/.test(q) ? [{ itemCode: Number(q) }] : [])] })
        .select("productId")
        .limit(200)
        .lean(),
      productsByBarcode(shopId, q),
    ]);
    and.push({ $or: [{ searchText: rx }, { _id: { $in: [...byCode.map((v) => v.productId), ...byBarcode] } }] });
  }

  if (params.stock && ["in", "low", "out"].includes(params.stock)) {
    const stock = await variantStock(shopId, scope, {});
    const perProduct = new Map<string, { total: number; low: number }>();
    for (const r of stock) {
      const p = perProduct.get(String(r.productId)) ?? { total: 0, low: 0 };
      p.total += r.total;
      p.low += r.low;
      perProduct.set(String(r.productId), p);
    }
    const ids = (pred: (s: { total: number; low: number }) => boolean) => [...perProduct].filter(([, s]) => pred(s)).map(([id]) => oid(id));
    if (params.stock === "in") and.push({ _id: { $in: ids((s) => s.total > 0) } });
    if (params.stock === "low") and.push({ _id: { $in: ids((s) => s.low > 0) } });
    if (params.stock === "out") and.push({ _id: { $nin: ids((s) => s.total > 0) } });
  }
  if (and.length) filter.$and = and;

  const sortKey = (params.sort && params.sort in SORTS ? params.sort : "updated") as keyof typeof SORTS;
  const page = Math.max(1, Math.min(10_000, Math.floor(params.page ?? 1)));
  const [total, docs] = await Promise.all([
    Product.countDocuments(filter),
    Product.find(filter)
      .sort({ ...SORTS[sortKey].sort, _id: 1 })
      .skip((page - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .lean(),
  ]);

  const rows = await toRows(ctx, scope, docs);
  return { rows, total, page, pageSize: PAGE_SIZE, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)), scope };
}

async function names(shopId: Types.ObjectId, docs: Pick<ProductDoc, "brandId" | "categoryId" | "subcategoryId">[]) {
  const brandIds = [...new Set(docs.map((d) => d.brandId).filter(Boolean).map(String))].map(oid);
  const catIds = [...new Set(docs.flatMap((d) => [d.categoryId, d.subcategoryId]).filter(Boolean).map(String))].map(oid);
  const [brands, cats] = await Promise.all([
    brandIds.length ? Brand.find({ shopId, _id: { $in: brandIds } }).select("name").lean() : [],
    catIds.length ? Category.find({ shopId, _id: { $in: catIds } }).select("name").lean() : [],
  ]);
  const map = new Map([...brands, ...cats].map((x) => [String(x._id), x.name]));
  return (id: Types.ObjectId | null | undefined) => (id ? (map.get(String(id)) ?? "") : "");
}

async function toRows(ctx: WorkspaceContext, scope: StockScope, docs: ProductDoc[]): Promise<ProductRow[]> {
  if (docs.length === 0) return [];
  const ids = docs.map((d) => d._id);
  const [nameOf, variants, stock] = await Promise.all([
    names(ctx.shop.id, docs),
    ProductVariant.find({ shopId: ctx.shop.id, productId: { $in: ids }, status: "active" }).select("productId").lean(),
    variantStock(ctx.shop.id, scope, { productId: { $in: ids } }),
  ]);
  const costs = canSeeCosts(ctx);
  const stockOf = new Map(stock.map((s) => [String(s._id), s]));
  const variantsOf = new Map<string, Types.ObjectId[]>();
  for (const v of variants) variantsOf.set(String(v.productId), [...(variantsOf.get(String(v.productId)) ?? []), v._id]);

  return docs.map((d) => {
    const vs = variantsOf.get(String(d._id)) ?? [];
    let total = 0;
    let low = 0;
    let out = 0;
    for (const v of vs) {
      const s = stockOf.get(String(v));
      total += s?.total ?? 0;
      low += s?.low ?? 0;
      if (!s || s.total <= 0) out += 1;
    }
    return {
      id: String(d._id),
      name: d.name,
      articleNumber: d.articleNumber,
      brand: nameOf(d.brandId),
      category: [nameOf(d.categoryId), nameOf(d.subcategoryId)].filter(Boolean).join(" / "),
      gender: d.gender as Gender,
      status: d.status as ProductStatus,
      mrp: d.mrp,
      sellingPrice: d.sellingPrice,
      purchasePrice: costs ? d.purchasePrice : null,
      image: d.images?.[0]?.url ?? null,
      sizeSystem: d.sizeSystem,
      sizes: [...(d.sizes ?? [])],
      colours: (d.colours ?? []).map((c) => ({ name: c.name, hex: c.hex ?? "" })),
      variantCount: vs.length,
      stock: { total, lowSizes: low, outSizes: out },
    };
  });
}

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------

export type VariantView = {
  id: string;
  sku: string;
  itemCode: number;
  internalBarcode: string;
  barcodeIssue: string;
  size: string;
  colour: string;
  colourHex: string;
  barcode: string;
  status: "active" | "inactive";
  purchasePrice: number | null;
  sellingPrice: number | null;
  imageAssetId: string | null;
  /** Stock per branch in scope; missing branch = never stocked there. */
  stock: Record<string, { quantity: number; threshold: number; lastMovementAt: string | null }>;
};

export type ProductDetail = Awaited<ReturnType<typeof getProduct>>;

export async function getProduct(ctx: WorkspaceContext, productId: string, branch?: string | null) {
  if (!Types.ObjectId.isValid(productId)) return null;
  const doc = await Product.findOne({ _id: oid(productId), shopId: ctx.shop.id }).lean();
  if (!doc) return null;
  const scope = stockScope(ctx, branch);
  const [nameOf, variants, rows, hasHistory] = await Promise.all([
    names(ctx.shop.id, [doc]),
    ProductVariant.find({ shopId: ctx.shop.id, productId: doc._id }).lean(),
    Inventory.find({ shopId: ctx.shop.id, productId: doc._id, branchId: { $in: scope.branchIds } }).select("variantId branchId quantity lowStockThreshold lastMovementAt").lean(),
    StockMovement.exists({ shopId: ctx.shop.id, productId: doc._id }),
  ]);
  const costs = canSeeCosts(ctx);
  const colourOrder = new Map((doc.colours ?? []).map((c, i) => [normalizeKey(c.name), i]));
  variants.sort((a, b) => (colourOrder.get(a.colourKey) ?? 99) - (colourOrder.get(b.colourKey) ?? 99) || compareSizes(a.size, b.size));

  const stock = new Map<string, VariantView["stock"]>();
  for (const r of rows) {
    const m = stock.get(String(r.variantId)) ?? {};
    m[String(r.branchId)] = { quantity: r.quantity, threshold: r.lowStockThreshold, lastMovementAt: r.lastMovementAt ? r.lastMovementAt.toISOString() : null };
    stock.set(String(r.variantId), m);
  }

  return {
    id: String(doc._id),
    name: doc.name,
    articleNumber: doc.articleNumber,
    brandId: doc.brandId ? String(doc.brandId) : "",
    brand: nameOf(doc.brandId),
    categoryId: doc.categoryId ? String(doc.categoryId) : "",
    category: nameOf(doc.categoryId),
    subcategoryId: doc.subcategoryId ? String(doc.subcategoryId) : "",
    subcategory: nameOf(doc.subcategoryId),
    gender: doc.gender as Gender,
    description: doc.description ?? "",
    material: doc.material ?? "",
    images: (doc.images ?? []).map((i) => ({ id: String(i.assetId), url: i.url, width: i.width ?? null, height: i.height ?? null })),
    purchasePrice: costs ? doc.purchasePrice : null,
    mrp: doc.mrp,
    sellingPrice: doc.sellingPrice,
    gstRate: doc.gstRate,
    hsnCode: doc.hsnCode ?? "",
    sizeSystem: doc.sizeSystem,
    sizes: [...(doc.sizes ?? [])],
    colours: (doc.colours ?? []).map((c) => ({ name: c.name, hex: c.hex ?? "" })),
    lowStockThreshold: doc.lowStockThreshold ?? 2,
    status: doc.status as ProductStatus,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
    hasHistory: Boolean(hasHistory),
    scope: { selected: scope.selected, label: scope.label, branches: scope.branches.filter((b) => scope.branchIds.some((id) => String(id) === b.id)) },
    variants: variants.map(
      (v): VariantView => ({
        id: String(v._id),
        sku: v.sku,
        itemCode: v.itemCode,
        internalBarcode: v.internalBarcode ?? "",
        barcodeIssue: v.barcodeIssue ?? "",
        size: v.size,
        colour: v.colour,
        colourHex: v.colourHex ?? "",
        barcode: v.barcode ?? "",
        status: v.status === "inactive" ? "inactive" : "active",
        purchasePrice: costs ? (v.purchasePrice ?? null) : null,
        sellingPrice: v.sellingPrice ?? null,
        imageAssetId: v.imageAssetId ? String(v.imageAssetId) : null,
        stock: stock.get(String(v._id)) ?? {},
      }),
    ),
  };
}

/** Summary used by the detail page header. */
export function stockSummary(detail: NonNullable<ProductDetail>) {
  let total = 0;
  let low = 0;
  let out = 0;
  for (const v of detail.variants.filter((x) => x.status === "active")) {
    const cells = Object.values(v.stock);
    const sum = cells.reduce((s, c) => s + c.quantity, 0);
    total += sum;
    low += cells.filter((c) => stockState(c.quantity, c.threshold) === "low").length;
    if (sum <= 0) out += 1;
  }
  return { total, low, out };
}

// ---------------------------------------------------------------------------
// Create, edit, duplicate
// ---------------------------------------------------------------------------

async function checkRefs(ctx: WorkspaceContext, input: Pick<ProductInput, "brandId" | "categoryId" | "subcategoryId">, current?: ProductDoc): Promise<Outcome | null> {
  const same = (a: unknown, b: string) => (a ? String(a) : "") === b;
  if (input.brandId) {
    const brand = await Brand.findOne({ _id: oid(input.brandId), shopId: ctx.shop.id }).lean();
    if (!brand || (brand.status === "archived" && !same(current?.brandId, input.brandId))) return { ok: false, field: "brandId", message: "Choose an active brand." };
  }
  if (input.categoryId) {
    const cat = await Category.findOne({ _id: oid(input.categoryId), shopId: ctx.shop.id, parentId: null }).lean();
    if (!cat || (cat.status === "archived" && !same(current?.categoryId, input.categoryId))) return { ok: false, field: "categoryId", message: "Choose an active category." };
  }
  if (input.subcategoryId) {
    const sub = await Category.findOne({ _id: oid(input.subcategoryId), shopId: ctx.shop.id, parentId: oid(input.categoryId) }).lean();
    if (!sub || (sub.status === "archived" && !same(current?.subcategoryId, input.subcategoryId))) return { ok: false, field: "subcategoryId", message: "Choose a subcategory of the selected category." };
  }
  return null;
}

async function articleTaken(shopId: Types.ObjectId, articleNumber: string, except?: Types.ObjectId) {
  return Product.exists({ shopId, articleKey: normalizeKey(articleNumber), ...(except ? { _id: { $ne: except } } : {}) });
}

async function brandName(shopId: Types.ObjectId, brandId: string) {
  if (!brandId) return "";
  return (await Brand.findOne({ _id: oid(brandId), shopId }).select("name").lean())?.name ?? "";
}

type Combo = { size: string; colour: string; hex: string };

const combos = (sizes: string[], colours: { name: string; hex: string }[]): Combo[] =>
  colours.flatMap((c) => sizes.map((size) => ({ size, colour: c.name, hex: c.hex })));

/** Creates variants with unique SKUs, item codes and internal barcodes. On failure removes what it created and rethrows. */
export async function createVariants(shopId: Types.ObjectId, productId: Types.ObjectId, articleNumber: string, list: Combo[]) {
  if (list.length === 0) return [] as VariantDoc[];
  const bases = list.map((c) => buildSku(articleNumber, c.colour, c.size));
  const taken = new Set(
    (await ProductVariant.find({ shopId, sku: { $in: bases.map((b) => new RegExp(`^${escapeRegex(b)}(-\\d+)?$`)) } }).select("sku").lean()).map((v) => v.sku),
  );
  const skus = bases.map((base) => {
    let sku = base;
    for (let n = 2; taken.has(sku); n++) sku = `${base}-${n}`;
    taken.add(sku);
    return sku;
  });
  const first = await nextNumbers(`item:${shopId}`, list.length);
  const docs = list.map((c, i) => ({
    _id: new Types.ObjectId(),
    shopId,
    productId,
    sku: skus[i],
    itemCode: first + i,
    size: c.size,
    sizeKey: normalizeKey(c.size),
    colour: c.colour,
    colourKey: normalizeKey(c.colour),
    colourHex: c.hex,
    status: "active" as const,
  }));
  const ids = docs.map((d) => d._id);
  try {
    const barcodes = await reserveForNew(docs);
    return (await ProductVariant.insertMany(docs.map((d, i) => ({ ...d, internalBarcode: barcodes[i] })), { ordered: true })).map((d) => d.toObject() as VariantDoc);
  } catch (error) {
    await ProductVariant.deleteMany({ shopId, _id: { $in: ids } });
    await cancelReservation(shopId, ids);
    throw error;
  }
}

export type OpeningStock = { branchId: string; cells: { size: string; colour: string; quantity: number }[] } | null;

export async function createProduct(ctx: WorkspaceContext, input: ProductInput, opening: OpeningStock, actorName: string): Promise<ProductOutcome> {
  if (await articleTaken(ctx.shop.id, input.articleNumber)) return { ok: false, field: "articleNumber", message: "Another product already has this article number." };
  const refError = await checkRefs(ctx, input);
  if (refError) return refError;
  const images = await resolveImages(ctx, input.images, null);
  if (!images.ok) return { ok: false, field: "images", message: images.message };
  if (opening && opening.cells.some((c) => c.quantity > 0) && !adjustableBranch(ctx, opening.branchId)) {
    return { ok: false, message: "You cannot add stock at that branch." };
  }
  const typed = input.barcodes.filter((b) => b.code);
  const barcodeErrors = await checkMany(ctx.shop.id, null, typed.map((b) => ({ at: barcodeField(b), code: b.code, variantId: null })));
  if (Object.keys(barcodeErrors).length) return { ok: false, message: "Some barcodes cannot be used. Nothing was saved yet.", fieldErrors: barcodeErrors };

  const userId = oid(ctx.userId);
  let product: ProductDoc;
  try {
    product = (
      await Product.create({
        shopId: ctx.shop.id,
        ...fieldsOf(input, images.images),
        searchText: searchTextOf(input.name, input.articleNumber, await brandName(ctx.shop.id, input.brandId), input.material),
        createdBy: userId,
        updatedBy: userId,
      })
    ).toObject() as ProductDoc;
  } catch (error) {
    if (isDuplicate(error)) return { ok: false, field: "articleNumber", message: "Another product already has this article number." };
    throw error;
  }

  let variants: VariantDoc[];
  try {
    variants = await createVariants(ctx.shop.id, product._id, input.articleNumber, combos(input.sizes, input.colours));
  } catch (error) {
    await Product.deleteOne({ _id: product._id, shopId: ctx.shop.id });
    if (isDuplicate(error)) return { ok: false, message: "Two sizes or colours produce the same item. Check for repeated sizes or colours." };
    throw error;
  }
  await markAttached(ctx.shop.id, product._id, images.images.map((i) => i.assetId));
  const unlinked = await saveTyped(ctx, product._id, variants, typed, actorName);
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "product.created", targetType: "product", targetId: String(product._id), targetLabel: `${input.articleNumber} ${input.name}` });

  let message = `${input.name} added with ${variants.length} ${variants.length === 1 ? "size and colour" : "sizes and colours"}.`;
  if (unlinked.length) message += ` Some barcodes were not saved: ${unlinked[0]} Add them from the product page.`;
  if (opening) {
    const stock = await applyOpening(ctx, product, variants, opening, actorName, input.lowStockThreshold);
    if (stock && !stock.ok) message += ` Opening stock was not saved: ${stock.message} Add it from the product page.`;
    else if (stock?.ok) message += ` Opening stock of ${stock.pairs} pairs recorded.`;
  }
  return { ok: true, message, productId: String(product._id) };
}

type TypedBarcode = ProductInput["barcodes"][number];
const barcodeField = (b: TypedBarcode) => `barcode:${normalizeKey(b.size)}|${normalizeKey(b.colour)}`;

/** Links barcodes typed on the product form; returns why any could not be. */
async function saveTyped(ctx: WorkspaceContext, productId: Types.ObjectId, variants: VariantDoc[], typed: TypedBarcode[], actorName: string) {
  const byKey = new Map(variants.map((v) => [`${v.sizeKey}|${v.colourKey}`, v]));
  const problems: string[] = [];
  // Emptied ones first, so a number can move from one size to another.
  for (const b of [...typed].sort((x, y) => Number(Boolean(x.code)) - Number(Boolean(y.code)))) {
    const v = byKey.get(`${normalizeKey(b.size)}|${normalizeKey(b.colour)}`);
    if (!v || (v.barcode ?? "") === b.code) continue;
    const r = await setMainBarcode({ shopId: ctx.shop.id, productId, variantId: v._id }, b.code, { id: ctx.userId, name: actorName }, "manual");
    if (!r.ok) problems.push(r.message);
  }
  return problems;
}

async function applyOpening(ctx: WorkspaceContext, product: ProductDoc, variants: VariantDoc[], opening: NonNullable<OpeningStock>, actorName: string, threshold: number) {
  const branch = adjustableBranch(ctx, opening.branchId);
  if (!branch) return { ok: false as const, message: "You cannot add stock at that branch." };
  const byKey = new Map(variants.map((v) => [`${v.sizeKey}|${v.colourKey}`, v]));
  const lines: StockLineInput[] = [];
  for (const cell of opening.cells) {
    if (cell.quantity <= 0) continue;
    const v = byKey.get(`${normalizeKey(cell.size)}|${normalizeKey(cell.colour)}`);
    if (!v) continue;
    lines.push({
      branchId: oid(branch.id),
      variantId: v._id,
      productId: product._id,
      type: "opening",
      delta: cell.quantity,
      lowStockThreshold: threshold,
      snapshot: { productName: product.name, articleNumber: product.articleNumber, sku: v.sku, size: v.size, colour: v.colour, branchName: branch.name },
    });
  }
  if (lines.length === 0) return null;
  const result = await applyStock({
    shopId: ctx.shop.id,
    key: `opening:${product._id}:${branch.id}`,
    kind: "opening",
    lines,
    reason: "Opening stock entered with the new product",
    reference: "",
    actor: { id: ctx.userId, name: actorName },
  });
  return result.ok ? { ok: true as const, pairs: lines.reduce((s, l) => s + l.delta, 0) } : { ok: false as const, message: result.message };
}

function fieldsOf(input: ProductInput, images: ProductImage[]) {
  return {
    name: input.name,
    articleNumber: input.articleNumber,
    articleKey: normalizeKey(input.articleNumber),
    brandId: input.brandId ? oid(input.brandId) : null,
    categoryId: input.categoryId ? oid(input.categoryId) : null,
    subcategoryId: input.subcategoryId ? oid(input.subcategoryId) : null,
    gender: input.gender as Gender,
    description: input.description,
    material: input.material,
    images,
    purchasePrice: input.purchasePrice!,
    mrp: input.mrp!,
    sellingPrice: input.sellingPrice!,
    gstRate: input.gstRate as ProductDoc["gstRate"],
    hsnCode: input.hsnCode,
    sizeSystem: input.sizeSystem as ProductDoc["sizeSystem"],
    sizes: input.sizes,
    colours: input.colours,
    lowStockThreshold: input.lowStockThreshold,
    status: input.status,
  };
}

export async function updateProduct(ctx: WorkspaceContext, productId: string, input: ProductInput, actorName: string): Promise<ProductOutcome> {
  const product = await Product.findOne({ _id: oid(productId), shopId: ctx.shop.id }).lean();
  if (!product) return { ok: false, message: "This product was not found." };
  if (product.status === "archived") return { ok: false, message: "Restore this product before editing it." };
  if (await articleTaken(ctx.shop.id, input.articleNumber, product._id)) return { ok: false, field: "articleNumber", message: "Another product already has this article number." };
  const refError = await checkRefs(ctx, input, product);
  if (refError) return refError;
  const images = await resolveImages(ctx, input.images, product._id);
  if (!images.ok) return { ok: false, field: "images", message: images.message };

  // Variants: keep matching ones, add new combinations, retire removed ones.
  const existing = await ProductVariant.find({ shopId: ctx.shop.id, productId: product._id }).lean();
  const wanted = combos(input.sizes, input.colours);
  const wantedKeys = new Map(wanted.map((c) => [`${normalizeKey(c.size)}|${normalizeKey(c.colour)}`, c]));
  const existingKeys = new Map(existing.map((v) => [`${v.sizeKey}|${v.colourKey}`, v]));
  const removed = existing.filter((v) => !wantedKeys.has(`${v.sizeKey}|${v.colourKey}`));

  if (removed.length) {
    const withStock = await Inventory.find({ shopId: ctx.shop.id, variantId: { $in: removed.map((v) => v._id) }, quantity: { $gt: 0 } })
      .select("variantId quantity")
      .lean();
    if (withStock.length) {
      const v = removed.find((r) => String(r._id) === String(withStock[0].variantId))!;
      const pairs = withStock.filter((w) => String(w.variantId) === String(v._id)).reduce((s, w) => s + w.quantity, 0);
      return {
        ok: false,
        field: "sizes",
        message: `${v.colour} size ${v.size} still has ${pairs} ${pairs === 1 ? "pair" : "pairs"} in stock. Remove or transfer that stock before taking the size or colour off this product.`,
      };
    }
  }

  // Barcodes typed on the form: only the ones that differ from what is saved.
  const typed = input.barcodes.filter((b) => {
    const v = existingKeys.get(`${normalizeKey(b.size)}|${normalizeKey(b.colour)}`);
    return wantedKeys.has(`${normalizeKey(b.size)}|${normalizeKey(b.colour)}`) && (v?.barcode ?? "") !== b.code;
  });
  const freed = new Set(typed.map((b) => existingKeys.get(`${normalizeKey(b.size)}|${normalizeKey(b.colour)}`)?.barcode).filter(Boolean).map((c) => canonicalKey(c!)));
  const barcodeErrors = await checkMany(
    ctx.shop.id,
    product._id,
    // A number another size gives up in this same save is checked when it is written.
    typed.filter((b) => b.code && !freed.has(canonicalKey(b.code))).map((b) => ({ at: barcodeField(b), code: b.code, variantId: existingKeys.get(`${normalizeKey(b.size)}|${normalizeKey(b.colour)}`)?._id ?? null })),
  );
  if (Object.keys(barcodeErrors).length) return { ok: false, message: "Some barcodes cannot be used. Nothing was saved yet.", fieldErrors: barcodeErrors };

  const added = [...wantedKeys].filter(([k]) => !existingKeys.has(k)).map(([, c]) => c);
  await createVariants(ctx.shop.id, product._id, input.articleNumber, added).catch((error) => {
    if (isDuplicate(error)) throw new Error("variant collision");
    throw error;
  });

  // Removed combinations: delete if they never had stock, otherwise keep them as inactive history.
  if (removed.length) {
    const used = new Set(
      (await Inventory.find({ shopId: ctx.shop.id, variantId: { $in: removed.map((v) => v._id) }, movementCount: { $gt: 0 } }).select("variantId").lean()).map((r) => String(r.variantId)),
    );
    // Sizes on a purchase order or receipt are kept too, so those documents stay usable.
    for (const id of await purchasedVariantIds(ctx.shop.id, { variantIds: removed.map((v) => v._id) })) used.add(id);
    for (const id of await soldVariantIds(ctx.shop.id, removed.map((v) => v._id))) used.add(id);
    const deletable = removed.filter((v) => !used.has(String(v._id))).map((v) => v._id);
    const retire = removed.filter((v) => used.has(String(v._id))).map((v) => v._id);
    if (deletable.length) {
      await Inventory.deleteMany({ shopId: ctx.shop.id, variantId: { $in: deletable }, quantity: 0, movementCount: 0 });
      await ProductVariant.deleteMany({ shopId: ctx.shop.id, _id: { $in: deletable } });
      await releaseBarcodes(ctx.shop.id, { variantIds: deletable });
    }
    if (retire.length) await ProductVariant.updateMany({ shopId: ctx.shop.id, _id: { $in: retire } }, { status: "inactive" });
  }
  // Re-added combinations become active again; colour swatches follow the product.
  const keptIds = existing.filter((v) => wantedKeys.has(`${v.sizeKey}|${v.colourKey}`)).map((v) => v._id);
  if (keptIds.length) await ProductVariant.updateMany({ shopId: ctx.shop.id, _id: { $in: keptIds }, status: "inactive", productId: product._id }, { status: "active" });
  for (const c of input.colours) {
    await ProductVariant.updateMany({ shopId: ctx.shop.id, productId: product._id, colourKey: normalizeKey(c.name), colourHex: { $ne: c.hex } }, { colourHex: c.hex });
  }

  const unlinked = typed.length ? await saveTyped(ctx, product._id, await ProductVariant.find({ shopId: ctx.shop.id, productId: product._id }).lean(), typed, actorName) : [];
  if (typed.length > unlinked.length) {
    const n = typed.length - unlinked.length;
    await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "barcode.changed", targetType: "product", targetId: productId, targetLabel: `${input.articleNumber} ${input.name}`, details: { change: `saved ${n} manufacturer ${n === 1 ? "barcode" : "barcodes"} of`, sizes: n } });
  }

  // Images: release the ones taken off, and unlink them from variants.
  const keep = new Set(images.images.map((i) => String(i.assetId)));
  const dropped = (product.images ?? []).filter((i) => !keep.has(String(i.assetId))).map((i) => i.assetId);
  if (dropped.length) await ProductVariant.updateMany({ shopId: ctx.shop.id, productId: product._id, imageAssetId: { $in: dropped } }, { imageAssetId: null });

  await Product.updateOne(
    { _id: product._id, shopId: ctx.shop.id },
    {
      ...fieldsOf(input, images.images),
      searchText: searchTextOf(input.name, input.articleNumber, await brandName(ctx.shop.id, input.brandId), input.material),
      updatedBy: oid(ctx.userId),
    },
  );
  await markAttached(ctx.shop.id, product._id, images.images.map((i) => i.assetId));
  await releaseImages(ctx.shop.id, dropped);

  const pricesChanged = product.mrp !== input.mrp || product.sellingPrice !== input.sellingPrice || product.purchasePrice !== input.purchasePrice || product.gstRate !== input.gstRate;
  await audit({
    shopId: ctx.shop.id,
    actorId: ctx.userId,
    action: "product.updated",
    targetType: "product",
    targetId: productId,
    targetLabel: `${input.articleNumber} ${input.name}`,
    details: pricesChanged ? { prices: { mrp: [product.mrp, input.mrp], sellingPrice: [product.sellingPrice, input.sellingPrice], gstRate: [product.gstRate, input.gstRate] } } : undefined,
  });

  const notes: string[] = [];
  if (added.length) notes.push(`${added.length} new ${added.length === 1 ? "size/colour" : "sizes/colours"} added`);
  if (removed.length) notes.push(`${removed.length} removed`);
  return { ok: true, message: `Changes saved${notes.length ? ` (${notes.join(", ")})` : ""}.${unlinked.length ? ` Some barcodes were not saved: ${unlinked[0]}` : ""}`, productId };
}

export async function duplicateProduct(ctx: WorkspaceContext, productId: string, articleNumber: string, name: string): Promise<ProductOutcome> {
  const source = await Product.findOne({ _id: oid(productId), shopId: ctx.shop.id }).lean();
  if (!source) return { ok: false, message: "This product was not found." };
  if (await articleTaken(ctx.shop.id, articleNumber)) return { ok: false, field: "articleNumber", message: "Another product already has this article number." };
  const userId = oid(ctx.userId);
  let copy: ProductDoc;
  try {
    copy = (
      await Product.create({
        shopId: ctx.shop.id,
        name,
        articleNumber,
        articleKey: normalizeKey(articleNumber),
        brandId: source.brandId,
        categoryId: source.categoryId,
        subcategoryId: source.subcategoryId,
        gender: source.gender,
        description: source.description,
        material: source.material,
        images: [],
        purchasePrice: source.purchasePrice,
        mrp: source.mrp,
        sellingPrice: source.sellingPrice,
        gstRate: source.gstRate,
        hsnCode: source.hsnCode,
        sizeSystem: source.sizeSystem,
        sizes: source.sizes,
        colours: source.colours,
        lowStockThreshold: source.lowStockThreshold,
        status: (source.status === "archived" ? "inactive" : source.status) as ProductStatus,
        searchText: searchTextOf(name, articleNumber, await brandName(ctx.shop.id, source.brandId ? String(source.brandId) : ""), source.material),
        duplicatedFrom: source._id,
        createdBy: userId,
        updatedBy: userId,
      })
    ).toObject() as ProductDoc;
  } catch (error) {
    if (isDuplicate(error)) return { ok: false, field: "articleNumber", message: "Another product already has this article number." };
    throw error;
  }
  try {
    await createVariants(ctx.shop.id, copy._id, articleNumber, combos(source.sizes ?? [], (source.colours ?? []).map((c) => ({ name: c.name, hex: c.hex ?? "" }))));
  } catch (error) {
    await Product.deleteOne({ _id: copy._id, shopId: ctx.shop.id });
    throw error;
  }
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "product.duplicated", targetType: "product", targetId: String(copy._id), targetLabel: `${articleNumber} ${name}`, details: { from: source.articleNumber } });
  return { ok: true, message: `Copy created as ${articleNumber}. It has new SKUs and no stock or images yet.`, productId: String(copy._id) };
}

export async function setProductStatus(ctx: WorkspaceContext, productId: string, status: ProductStatus): Promise<Outcome> {
  const product = await Product.findOne({ _id: oid(productId), shopId: ctx.shop.id }).lean();
  if (!product) return { ok: false, message: "This product was not found." };
  if (product.status === status) return { ok: true, message: "No change." };
  await Product.updateOne({ _id: product._id, shopId: ctx.shop.id }, { status, updatedBy: oid(ctx.userId) });
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "product.status_changed", targetType: "product", targetId: productId, targetLabel: `${product.articleNumber} ${product.name}`, details: { from: product.status, to: status } });
  if (status === "archived") {
    const pairs = (await Inventory.aggregate<{ n: number }>([{ $match: { shopId: ctx.shop.id, productId: product._id } }, { $group: { _id: null, n: { $sum: "$quantity" } } }]))[0]?.n ?? 0;
    return { ok: true, message: pairs > 0 ? `${product.name} archived. Its ${pairs} pairs stay in stock records; restore it to sell them.` : `${product.name} archived.` };
  }
  return { ok: true, message: product.status === "archived" ? `${product.name} restored.` : `${product.name} is now ${status}.` };
}

/** Permanent deletion, only for a product that never had stock. Everything else is archived. */
export async function deleteProduct(ctx: WorkspaceContext, productId: string): Promise<Outcome> {
  const product = await Product.findOne({ _id: oid(productId), shopId: ctx.shop.id }).lean();
  if (!product) return { ok: false, message: "This product was not found." };
  const [history, stocked] = await Promise.all([
    StockMovement.exists({ shopId: ctx.shop.id, productId: product._id }),
    Inventory.exists({ shopId: ctx.shop.id, productId: product._id, $or: [{ quantity: { $gt: 0 } }, { movementCount: { $gt: 0 } }] }),
  ]);
  if (history || stocked) return { ok: false, message: "This product has stock history, so it cannot be deleted. Archive it instead." };
  if ((await purchasedVariantIds(ctx.shop.id, { productId: product._id })).length) return { ok: false, message: "This product is on a purchase order, so it cannot be deleted. Archive it instead." };
  await Inventory.deleteMany({ shopId: ctx.shop.id, productId: product._id, quantity: 0, movementCount: 0 });
  await ProductVariant.deleteMany({ shopId: ctx.shop.id, productId: product._id });
  await Product.deleteOne({ _id: product._id, shopId: ctx.shop.id });
  await releaseBarcodes(ctx.shop.id, { productId: product._id });
  await releaseImages(
    ctx.shop.id,
    (product.images ?? []).map((i) => i.assetId),
  );
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "product.deleted", targetType: "product", targetId: productId, targetLabel: `${product.articleNumber} ${product.name}` });
  return { ok: true, message: `${product.name} deleted.` };
}

export async function updateVariant(ctx: WorkspaceContext, variantId: string, input: VariantUpdateInput, actorName: string): Promise<Outcome> {
  const variant = await ProductVariant.findOne({ _id: oid(variantId), shopId: ctx.shop.id }).lean();
  if (!variant) return { ok: false, message: "This size and colour was not found." };
  const product = await Product.findOne({ _id: variant.productId, shopId: ctx.shop.id }).select("mrp images status").lean();
  if (!product) return { ok: false, message: "This product was not found." };
  if (input.sellingPrice !== null && input.sellingPrice > product.mrp) return { ok: false, field: "sellingPrice", message: "The selling price cannot be more than the MRP." };
  if (input.imageAssetId && !(product.images ?? []).some((i) => String(i.assetId) === input.imageAssetId)) {
    return { ok: false, field: "imageAssetId", message: "Choose one of this product's images." };
  }
  // Unchanged barcodes are left alone, so a flagged one does not block a price change.
  if (input.barcode !== (variant.barcode ?? "")) {
    const saved = await setMainBarcode({ shopId: ctx.shop.id, productId: variant.productId, variantId: variant._id }, input.barcode, { id: ctx.userId, name: actorName }, "manual");
    if (!saved.ok) return { ok: false, field: "barcode", message: saved.message };
    await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "barcode.changed", targetType: "product", targetId: String(variant.productId), targetLabel: variant.sku, details: { change: input.barcode ? `set barcode ${input.barcode} on` : `removed barcode ${variant.barcode} from`, from: variant.barcode, to: input.barcode } });
  }
  await ProductVariant.updateOne(
    { _id: variant._id, shopId: ctx.shop.id },
    { purchasePrice: input.purchasePrice, sellingPrice: input.sellingPrice, imageAssetId: input.imageAssetId ? oid(input.imageAssetId) : null, status: input.status },
  );
  await Product.updateOne({ _id: variant.productId, shopId: ctx.shop.id }, { updatedBy: oid(ctx.userId) });
  return { ok: true, message: `${variant.colour} size ${variant.size} saved.` };
}

// ---------------------------------------------------------------------------
// Variant search (transfers)
// ---------------------------------------------------------------------------

export type VariantPick = { productId: string; productName: string; articleNumber: string; image: string | null; variants: { id: string; sku: string; size: string; colour: string; colourHex: string; available: number }[] };

/** Active products matching the search, with stock at one branch the member may see. */
export async function searchVariantsAtBranch(ctx: WorkspaceContext, q: string, branchId: string): Promise<VariantPick[]> {
  const scope = stockScope(ctx, branchId);
  if (scope.selected !== branchId) return [];
  const term = q.trim().slice(0, 60);
  if (term.length < 1) return [];
  const rx = new RegExp(escapeRegex(term.toLowerCase()), "i");
  const byCode = await ProductVariant.find({ shopId: ctx.shop.id, $or: [{ sku: new RegExp(`^${escapeRegex(term.toUpperCase())}`) }, { barcode: term }] }).select("productId").limit(50).lean();
  const byBarcode = await productsByBarcode(ctx.shop.id, term);
  const products = await Product.find({ shopId: ctx.shop.id, status: { $ne: "archived" }, $or: [{ searchText: rx }, { _id: { $in: [...byCode.map((v) => v.productId), ...byBarcode] } }] })
    .sort({ updatedAt: -1 })
    .limit(8)
    .lean();
  if (products.length === 0) return [];
  const ids = products.map((p) => p._id);
  const [variants, rows] = await Promise.all([
    ProductVariant.find({ shopId: ctx.shop.id, productId: { $in: ids }, status: "active" }).lean(),
    Inventory.find({ shopId: ctx.shop.id, productId: { $in: ids }, branchId: oid(branchId) }).select("variantId quantity").lean(),
  ]);
  const qty = new Map(rows.map((r) => [String(r.variantId), r.quantity]));
  return products.map((p) => {
    const colourOrder = new Map((p.colours ?? []).map((c, i) => [normalizeKey(c.name), i]));
    return {
      productId: String(p._id),
      productName: p.name,
      articleNumber: p.articleNumber,
      image: p.images?.[0]?.url ?? null,
      variants: variants
        .filter((v) => String(v.productId) === String(p._id))
        .sort((a, b) => (colourOrder.get(a.colourKey) ?? 99) - (colourOrder.get(b.colourKey) ?? 99) || compareSizes(a.size, b.size))
        .map((v) => ({ id: String(v._id), sku: v.sku, size: v.size, colour: v.colour, colourHex: v.colourHex ?? "", available: qty.get(String(v._id)) ?? 0 })),
    };
  });
}
