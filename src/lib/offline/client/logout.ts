import { ask } from "./api";
import { counterDb, counterIndex, deleteCounter, scopeKey, UNSENT, WAITING, writeHint, type CounterEntry } from "./db";
import { syncNow } from "./sync";

/**
 * Logging out of a browser that is an offline counter. Whatever is safe on
 * the server is removed from the device; whatever is not stays, locked, until
 * the same person logs in again.
 */
export const setCurrentPerson = (userId: string) => counterIndex().info.put({ key: "current", value: userId });
async function mine(): Promise<CounterEntry[]> {
  const who = await counterIndex().info.get("current");
  return who ? counterIndex().counters.where("userId").equals(who.value).toArray() : [];
}

/** Sends what it can, then says what would be left behind. */
export async function beforeLogout() {
  let unsent = 0;
  let held = 0;
  for (const c of await mine()) {
    const db = counterDb(c);
    if (await db.sales.where("status").anyOf(WAITING).count()) await syncNow(db, { force: true, sendOnly: true });
    unsent += await db.sales.where("status").anyOf(UNSENT).count();
    held += await db.held.count();
  }
  return { unsent, held };
}

export async function clearForLogout() {
  for (const c of await mine()) {
    const db = counterDb(c);
    if (await db.sales.where("status").anyOf(UNSENT).count()) {
      await db.transaction("rw", db.tables, async () => {
        for (const t of [db.products, db.variants, db.codes, db.brands, db.categories, db.customers, db.serverSales, db.stock, db.drafts, db.held]) await t.clear();
        await db.meta.bulkDelete(["readyAt", "catalogue", "stock", "progress"]);
      });
      await counterIndex().counters.update(scopeKey(c), { loggedOut: true, ready: false });
    } else {
      const counter = await db.read("counter");
      await deleteCounter(c);
      writeHint(scopeKey(c), null);
      // Its set-aside pairs go back to general stock; without an answer they return by themselves later.
      if (counter) await ask(c.slug, "close", { deviceId: counter.id }, 8_000);
    }
  }
  await counterIndex().info.delete("current");
}
