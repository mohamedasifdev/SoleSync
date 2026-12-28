/**
 * A throwaway database with two shops. Uses TEST_MONGODB_URI (a server or
 * cluster) or MongoDB on this computer, always in a new database whose name
 * starts with solesync_test_, and drops only that one afterwards.
 */
import { randomBytes } from "node:crypto";

export async function openShop(name) {
  const url = new URL(process.env.TEST_MONGODB_URI || "mongodb://127.0.0.1:27017");
  const database = `solesync_test_${name}_${randomBytes(3).toString("hex")}`;
  url.pathname = `/${database}`;
  process.env.MONGODB_URI = url.href;
  process.env.AUTH_SECRET ||= randomBytes(32).toString("hex"); // for signatures, never a real one
  const { default: mongoose } = await import("mongoose");
  const { connectDB } = await import("@/lib/db");
  await connectDB();
  const models = Object.fromEntries(await Promise.all(["User", "Shop", "Branch", "ShopMembership", "Product", "ProductVariant", "Barcode", "StockCount", "Labels", "Inventory", "StockMovement", "Sales", "Purchasing", "Customer", "Supplier", "Expense", "SavedReport", "StockOperation", "Offline", "Assistant", "Intelligence", "RateLimit"].map(async (m) => [m, await import(`@/models/${m}`)])));
  const { User } = models.User;
  const { Shop } = models.Shop;
  const { Branch } = models.Branch;
  const { ShopMembership } = models.ShopMembership;
  for (const m of mongoose.modelNames()) await mongoose.model(m).init();

  const person = (n) => User.create({ name: n, email: `${n.toLowerCase().replace(/\W+/g, ".")}@example.test`, emailVerified: new Date(), onboardingCompleted: true });
  const [owner, manager, staff, other] = await Promise.all(["Test Owner", "Test Manager", "Test Staff", "Other Owner"].map(person));
  const shop = async (slug, who, displayName) => {
    const s = await Shop.create({
      shopCode: slug.toUpperCase().slice(0, 8), slug, ownerId: who._id, onboardingStatus: "completed",
      business: { shopName: displayName, ownerName: who.name, email: who.email, mobile: "9000000000", businessType: "retail", gstStatus: "registered", gstin: "33ABCDE1234F1Z5" },
      address: { street: "1 Test Street", city: "Chennai", district: "Chennai", state: "Tamil Nadu", country: "India", pincode: "600001" },
      branding: { displayName },
    });
    await ShopMembership.create({ shopId: s._id, userId: who._id, role: "owner" });
    return s;
  };
  const alpha = await shop("test-alpha", owner, "Alpha Footwear (test)");
  const beta = await shop("test-beta", other, "Beta Footwear (test)");
  const main = await Branch.create({ shopId: alpha._id, name: "Main", code: "MAIN", isMain: true });
  const second = await Branch.create({ shopId: alpha._id, name: "Second", code: "SEC", isMain: false });
  const betaMain = await Branch.create({ shopId: beta._id, name: "Main", code: "MAIN", isMain: true });
  await ShopMembership.create({ shopId: alpha._id, userId: manager._id, role: "manager", branchIds: [main._id] });
  await ShopMembership.create({ shopId: alpha._id, userId: staff._id, role: "staff", branchIds: [main._id] });

  const { authorize } = await import("@/lib/rbac/context");
  const { createProduct } = await import("@/lib/inventory/products");
  const { productSchema } = await import("@/lib/inventory/validation");
  const people = { owner, manager, staff, other };
  /** Acts as this person in a shop. */
  const as = async (who, slug = who === "other" ? "test-beta" : "test-alpha") => {
    globalThis.__userId = String(people[who]._id);
    const a = await authorize(slug, "workspace.view");
    if (!a.ok) throw new Error(a.message);
    return a.ctx;
  };
  const productInput = (articleNumber, more = {}) =>
    productSchema.parse({ name: `Shoe ${articleNumber}`, articleNumber, gender: "men", purchasePrice: "500", mrp: "1000", sellingPrice: "800", gstRate: 12, sizeSystem: "uk", sizes: ["7", "8"], colours: [{ name: "Black", hex: "#111111" }, { name: "Tan", hex: "#b07a46" }], ...more });
  /** A product with 10 pairs of each size at Main, and its variants by "7B", "8T". */
  const product = async (ctx, articleNumber, more, pairs = 10) => {
    const input = productInput(articleNumber, more);
    const branchId = String(ctx.shop.slug === "test-alpha" ? main._id : betaMain._id);
    const cells = input.sizes.flatMap((size) => input.colours.map((c) => ({ size, colour: c.name, quantity: pairs })));
    const r = await createProduct(ctx, input, pairs ? { branchId, cells } : null, "Test");
    if (!r.ok) throw Object.assign(new Error(r.message), { result: r });
    const list = await models.ProductVariant.ProductVariant.find({ productId: r.productId }).lean();
    return { id: r.productId, list, v: Object.fromEntries(list.map((x) => [`${x.size}${x.colour[0]}`, x])) };
  };
  return {
    mongoose, people, alpha, beta, main, second, betaMain, as, product, productInput,
    ...Object.fromEntries(Object.values(models).flatMap((m) => Object.entries(m).filter(([, v]) => typeof v === "function"))),
    close: async () => {
      if (!mongoose.connection.name.startsWith("solesync_test_")) throw new Error("Refusing to drop a database that is not a test one.");
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    },
  };
}
export const key = () => randomBytes(12).toString("hex");
