import { CLOCK_SLACK_MS, type BillingStamp, type OfflineGrant } from "../shared";
import { connection } from "./connection";
import { counterIndex, scopeKey, UNSENT, type CounterDB, type Rules } from "./db";

/** Who may sell here, until when, and by which clock. */

const bytes = (b64url: string) => Uint8Array.from(atob(b64url.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const readBody = <T,>(token: string) => JSON.parse(new TextDecoder().decode(bytes(token.split(".")[0]))) as T;
/** Only the server can check a stamp; the counter reads it. */
export const openStamp = (token: string) => readBody<BillingStamp>(token);

/** The grant, if the server really signed it. */
export async function openGrant(token: string, publicKey: JsonWebKey): Promise<OfflineGrant | null> {
  try {
    const [body, sig, extra] = token.split(".");
    if (!body || !sig || extra !== undefined) return null;
    const key = await crypto.subtle.importKey("jwk", publicKey, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const good = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, bytes(sig), new TextEncoder().encode(body));
    return good ? readBody<OfflineGrant>(token) : null;
  } catch {
    return null;
  }
}

// --- Time -------------------------------------------------------------------------------------

/** Remembers the server's clock, and the latest moment this counter has seen. */
export async function setClock(db: CounterDB, serverNow: number, askedAt: number) {
  const offset = Math.round(serverNow - (askedAt + Date.now()) / 2);
  await db.transaction("rw", db.meta, async () => {
    const c = await db.read("clock");
    // A server time earlier than one seen before means the old one was wrong, not that time went back.
    await db.write("clock", { offset, high: Math.max(serverNow, Math.min(c?.high ?? 0, serverNow + CLOCK_SLACK_MS)) });
  });
}
export async function clockNow(db: CounterDB) {
  const c = await db.read("clock");
  const now = Date.now() + (connection().offset ?? c?.offset ?? 0);
  return { now, wrong: Boolean(c && now < c.high - CLOCK_SLACK_MS) };
}

// --- May this counter sell? ----------------------------------------------------------------------

export type Refused = { code: "not_ready" | "blocked" | "expired" | "stale" | "clock" | "full" | "logged_out" | "tampered"; message: string };
export type Allowed = { rules: Rules; now: number };

export async function checkAccess(db: CounterDB): Promise<{ ok: true } & Allowed | ({ ok: false } & Refused)> {
  const no = (code: Refused["code"], message: string) => ({ ok: false as const, code, message });
  const [ready, rules, counter, block, entry] = await Promise.all([db.read("readyAt"), db.read("rules"), db.read("counter"), db.read("block"), counterIndex().counters.get(scopeKey(db.scope))]);
  if (!ready || !rules || !counter) return no("not_ready", "This counter is not prepared for offline billing yet.");
  if (entry?.loggedOut) return no("logged_out", "You logged out on this device. Connect to the internet and log in to bill again.");
  if (block) return no("blocked", block.message);
  const grant = await openGrant(rules.grantToken, counter.publicKey);
  const { shopId, userId, branchId } = db.scope;
  if (!grant || grant.shop !== shopId || grant.user !== userId || grant.branch !== branchId || grant.device !== counter.id) return no("tampered", "The offline authorization on this device is not valid. Connect to the internet to renew it.");
  const { now, wrong } = await clockNow(db);
  if (wrong || now < grant.iat - CLOCK_SLACK_MS) return no("clock", "This device's clock was set back. Correct the date and time, or connect to the internet.");
  if (now > grant.exp) return no("expired", "Offline authorization expired. Connect to the internet to continue.");
  if (now - rules.stamp.at > grant.maxCacheHours * 3_600_000) return no("stale", `Prices and stock are more than ${grant.maxCacheHours} hours old. Connect to the internet to refresh them.`);
  if ((await db.sales.where("status").anyOf(UNSENT).count()) >= grant.maxPending) return no("full", `${grant.maxPending} bills are waiting to be synchronized, the most this counter may hold. Connect to the internet to send them.`);
  return { ok: true, rules: { ...rules, grant }, now };
}

// --- PIN --------------------------------------------------------------------------------------------

const ROUNDS = 310_000;
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function slowHash(pin: string, salt: string, rounds: number) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: rounds }, key, 256));
}
export const pinProblem = (pin: string) =>
  !/^\d{6,8}$/.test(pin) ? "Use 6 to 8 digits." : /^(\d)\1+$/.test(pin) || "0123456789".includes(pin) || "9876543210".includes(pin) ? "This PIN is too easy to guess." : null;
export async function setPin(db: CounterDB, pin: string) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  await db.write("pin", { salt, hash: await slowHash(pin, salt, ROUNDS), rounds: ROUNDS, fails: 0, lockedUntil: 0 });
}
/** Five wrong tries, then a wait that doubles each time, up to an hour. */
export async function tryPin(db: CounterDB, pin: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const p = await db.read("pin");
  if (!p) return { ok: false, message: "No PIN was set on this device. Connect to the internet and log in." };
  const wait = p.lockedUntil - Date.now();
  // A clock set far back must not lock someone out for years.
  if (wait > 0 && wait <= 3_600_000) return { ok: false, message: `Too many wrong tries. Try again in ${wait > 90_000 ? `${Math.ceil(wait / 60_000)} minutes` : `${Math.ceil(wait / 1000)} seconds`}.` };
  // Counted before the check, so closing the page does not give free tries.
  const fails = p.fails + 1;
  await db.write("pin", { ...p, fails, lockedUntil: fails >= 5 ? Date.now() + Math.min(3_600_000, 30_000 * 2 ** (fails - 5)) : 0 });
  if ((await slowHash(pin, p.salt, p.rounds)) !== p.hash) return { ok: false, message: fails >= 5 ? "Wrong PIN. Wait a moment before the next try." : `Wrong PIN. ${5 - fails} ${fails === 4 ? "try" : "tries"} left.` };
  await db.write("pin", { ...p, fails: 0, lockedUntil: 0 });
  return { ok: true };
}
