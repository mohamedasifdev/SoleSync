/**
 * Gives a shop barcode to every size and colour without one, and enters
 * manufacturer barcodes typed in earlier versions into the barcode registry.
 * The Barcodes & labels page does the same with a button; this is for large
 * catalogues or many shops.
 *
 *   npm run barcodes:backfill -- --dry-run          shows what would change
 *   npm run barcodes:backfill -- --shop=my-shop     one shop, by its address
 *   npm run barcodes:backfill                       every shop
 *
 * It only adds. Existing barcodes never change, and it can be stopped and
 * started again at any time.
 */
import mongoose from "mongoose";
import { NEEDS_BARCODE, backfillInternal, registerTyped } from "../src/lib/barcodes/backfill.ts";

const dry = process.argv.includes("--dry-run");
const slug = process.argv.find((a) => a.startsWith("--shop="))?.slice(7);
const unknown = process.argv.slice(2).find((a) => a !== "--dry-run" && !a.startsWith("--shop="));
if (unknown) {
  console.error(`Unknown option ${unknown}. Use --dry-run and --shop=<address>.`);
  process.exit(1);
}
if (!process.env.MONGODB_URI) {
  console.error("MONGODB_URI is not set. Run this through npm, which reads .env.local.");
  process.exit(1);
}

const BATCH = 500;
const n = (v) => v.toLocaleString("en-IN");
await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
try {
  const db = mongoose.connection.db;
  const c = { variants: db.collection("productvariants"), barcodes: db.collection("barcodes") };
  const shops = await db.collection("shops").find(slug ? { slug } : {}, { projection: { slug: 1 } }).toArray();
  if (slug && !shops.length) throw new Error(`No shop has the address "${slug}".`);
  // The unique index is what keeps numbers apart, so nothing starts without it.
  if (!dry) await c.barcodes.createIndex({ shopId: 1, key: 1 }, { unique: true });
  const actor = { id: null, name: "Backfill" };
  let conflicts = 0;
  for (const shop of shops) {
    const match = { shopId: shop._id };
    const missing = await c.variants.countDocuments({ $and: [match, NEEDS_BARCODE] });
    const total = await c.variants.countDocuments(match);
    let done = 0;
    if (!dry) {
      for (;;) {
        const r = await backfillInternal(c, match, BATCH, actor);
        done += r.done;
        if (!r.lastId) break;
        if (missing > BATCH) console.log(`  ${shop.slug}: ${n(done)} of ${n(missing)}`);
      }
    }
    let registered = 0;
    const clashes = [];
    for (let after = null; ; ) {
      const r = await registerTyped(c, match, BATCH, after, actor, dry);
      registered += r.registered;
      clashes.push(...r.conflicts);
      after = r.lastId;
      if (r.checked < BATCH) break;
    }
    conflicts += clashes.length;
    console.log(`${shop.slug}: ${n(total)} items. ${dry ? `${n(missing)} would get a shop barcode, ${n(registered)} manufacturer barcodes would be entered` : `${n(done)} shop barcodes created, ${n(registered)} manufacturer barcodes entered`}, ${n(clashes.length)} conflicts.`);
    for (const x of clashes.slice(0, 20)) console.log(`  conflict: ${x.code} on item ${x.variantId} is already used by ${x.holder ?? "another product"}`);
    if (clashes.length > 20) console.log(`  and ${n(clashes.length - 20)} more; see Barcode conflicts on the Barcodes & labels page.`);
  }
  console.log(dry ? "Dry run: nothing was changed." : `Done.${conflicts ? " Conflicts were marked for a person to decide." : ""}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
