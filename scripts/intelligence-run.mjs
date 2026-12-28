/**
 * Calculates forecasts from the command line, for hosts without a scheduler.
 *
 *   npm run intelligence:run                       shops whose forecast is a day old
 *   npm run intelligence:run -- --shop=my-shop     one shop, by its address, now
 *
 * It reads bills, returns, stock and purchases and writes only its own
 * results. It can be stopped and started again at any time.
 */
const slug = process.argv.find((a) => a.startsWith("--shop="))?.slice(7);
const unknown = process.argv.slice(2).find((a) => !a.startsWith("--shop="));
if (unknown || slug === "") {
  console.error(`Unknown option ${unknown ?? "--shop="}. Use --shop=<address>.`);
  process.exit(1);
}
if (!process.env.MONGODB_URI) {
  console.error("MONGODB_URI is not set. Run this through npm, which reads .env.local.");
  process.exit(1);
}
const { connectDB } = await import("@/lib/db");
const mongoose = await connectDB();
try {
  if (slug) {
    const { Shop } = await import("@/models/Shop");
    const { runForecast } = await import("@/lib/intelligence/run");
    const shop = await Shop.findOne({ slug }).select("_id").lean();
    if (!shop) throw new Error(`No shop has the address "${slug}".`);
    const r = await runForecast(shop._id, "script");
    console.log(r.message);
    if (!r.ok) process.exitCode = 1;
  } else {
    const { runDue } = await import("@/lib/intelligence/schedule");
    const r = await runDue(60 * 60_000, "script");
    console.log(`Shops with an old forecast: ${r.due}. Calculated: ${r.done}. Failed: ${r.failed}.`);
    if (r.failed) process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect?.();
}
