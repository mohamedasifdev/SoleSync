import "server-only";
import { createECDH, createHash, createHmac, createPrivateKey, createPublicKey, hkdfSync, sign, timingSafeEqual, verify, type KeyObject } from "node:crypto";
import { ITEM_FIELDS, type BillingStamp, type OfflineGrant, type SignedItem } from "./shared";

/**
 * Signatures for offline counters. Every key comes from AUTH_SECRET, so there
 * is nothing more to configure; changing that secret ends all sessions and
 * sends bills made before the change to review.
 *
 * Grants use a key pair, because the counter checks them with no connection.
 * Prices and billing rules only ever come back to this server, so a keyed hash
 * is enough and much shorter.
 */
function derive(purpose: string, bytes: number) {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set.");
  return Buffer.from(hkdfSync("sha256", secret, "solesync-offline", purpose, bytes));
}

let keys: { from: string; privateKey: KeyObject; publicKey: KeyObject; jwk: JsonWebKey } | null = null;
function pair() {
  const from = createHash("sha256").update(process.env.AUTH_SECRET ?? "").digest("hex");
  if (keys?.from === from) return keys;
  const ecdh = createECDH("prime256v1");
  // One derivation in 2^32 is not a valid key; the next one is used.
  for (let i = 0; ; i++) {
    const d = derive(`grant-key:${i}`, 32);
    try {
      ecdh.setPrivateKey(d);
    } catch {
      continue;
    }
    const point = ecdh.getPublicKey();
    const jwk = { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") };
    keys = { from, jwk, privateKey: createPrivateKey({ key: { ...jwk, d: d.toString("base64url") }, format: "jwk" }), publicKey: createPublicKey({ key: jwk, format: "jwk" }) };
    return keys;
  }
}
export const grantPublicKey = (): JsonWebKey => pair().jwk;

export function signGrant(grant: OfflineGrant) {
  const body = Buffer.from(JSON.stringify(grant)).toString("base64url");
  return `${body}.${sign("sha256", Buffer.from(body), { key: pair().privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}

const parts = (token: string) => {
  const [body, sig, extra] = String(token).split(".");
  return body && sig && extra === undefined ? { body, sig } : null;
};
export function readGrant(token: string): OfflineGrant | null {
  const p = parts(token);
  try {
    if (!p || !verify("sha256", Buffer.from(p.body), { key: pair().publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(p.sig, "base64url"))) return null;
    return JSON.parse(Buffer.from(p.body, "base64url").toString()) as OfflineGrant;
  } catch {
    return null;
  }
}

const mac = (purpose: string, text: string) => createHmac("sha256", derive(purpose, 32)).update(text);
const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

export function signStamp(stamp: BillingStamp) {
  const body = Buffer.from(JSON.stringify(stamp)).toString("base64url");
  return `${body}.${mac("stamp", body).digest("base64url")}`;
}
export function readStamp(token: string): BillingStamp | null {
  const p = parts(token);
  if (!p || !same(mac("stamp", p.body).digest(), Buffer.from(p.sig, "base64url"))) return null;
  return JSON.parse(Buffer.from(p.body, "base64url").toString()) as BillingStamp;
}

/** Signs many items with one derived key. 128 bits is plenty for a value only this server checks. */
export function itemSigner(shopId: string) {
  const key = derive("item", 32);
  const digest = (item: SignedItem) => createHmac("sha256", key).update(JSON.stringify([shopId, ...ITEM_FIELDS.map((f) => item[f])])).digest().subarray(0, 16);
  return { sign: (item: SignedItem) => digest(item).toString("base64url"), check: (item: SignedItem, sig: string) => same(digest(item), Buffer.from(sig, "base64url")) };
}

/** Of the parsed bill, so key order and spacing never matter. */
export const contentHash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
