import "server-only";
import { Types } from "mongoose";
import { formatPaise } from "@/lib/inventory/constants";
import { todayIn } from "@/lib/purchases/constants";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { aboveMrp, cartFingerprint, findHeld, saleRecords, settle, type ResolvedCart } from "@/lib/sales/billing";
import { customerSnapshot, loadSellables, unitCosts, type Sellable } from "@/lib/sales/common";
import { supplyTypeOf } from "@/lib/sales/constants";
import { createCustomer } from "@/lib/sales/customers";
import { runSaleOperation } from "@/lib/sales/posting";
import { effectiveDiscountBp, priceSale } from "@/lib/sales/pricing";
import { ensureOfflineIndexes, OfflineDevice, OfflineOperation, type OfflineDeviceDoc, type OfflineEvent, type OfflineOperationDoc } from "@/models/Offline";
import { Product } from "@/models/Product";
import { ProductVariant } from "@/models/ProductVariant";
import { Sale } from "@/models/Sales";
import { offlineSettings } from "./settings";
import { CLOCK_SLACK_MS, offlineSaleSchema, REVIEW_REASONS, type OfflineSale, type ReviewReason, type SyncResult } from "./shared";
import { contentHash, itemSigner, readGrant, readStamp } from "./signing";

/**
 * Taking in bills made without internet.
 *
 * Every bill is written down first, exactly as the counter sent it, and only
 * then checked and posted. So whatever happens next (a refusal, a crash, a
 * person who lost access) the bill is on the server and a person can decide.
 *
 * Nothing the counter says is trusted: prices, rules and authorization come
 * back with this server's own signatures, the total is worked out again, and
 * a bill that does not match goes to review. What the customer paid is never
 * changed.
 */

const oid = (id: string) => new Types.ObjectId(id);
const isDuplicate = (e: unknown) => (e as { code?: number })?.code === 11000;
const event = (by: string, what: string, note = ""): OfflineEvent => ({ at: new Date(), by, what, note });

/** Test hook: lets the integration tests interrupt an upload part-way. */
const fault = (step: string) => (globalThis as { __offlineFault?: (step: string) => void }).__offlineFault?.(step);

export const resultOf = (op: Pick<OfflineOperationDoc, "operationId" | "status" | "saleId" | "saleNumber" | "syncedAt" | "reasons" | "message">): SyncResult => {
  const { operationId } = op;
  if (op.status === "synced") return { operationId, status: "synced", saleId: String(op.saleId), number: op.saleNumber, at: op.syncedAt?.getTime() ?? 0 };
  if (op.status === "review") return { operationId, status: "review", reason: op.reasons[0] ?? "bad_signature", message: op.message };
  if (op.status === "closed") return { operationId, status: "closed", message: op.message };
  return { operationId, status: "retry", message: "The server is still working on this bill." };
};

/** Who is sending. `ctx` is null for someone whose access to the shop has ended. */
export type Sender = { userId: string; name: string; shopId: Types.ObjectId; ctx: WorkspaceContext | null };

/** Takes in one bill. Sending it again returns what happened the first time. */
export async function receiveSale(sender: Sender, raw: unknown): Promise<SyncResult> {
  const operationId = String((raw as { operationId?: unknown } | null)?.operationId ?? "").slice(0, 80);
  const parsed = offlineSaleSchema.safeParse(raw);
  if (!parsed.success) return { operationId, status: "rejected", message: "The server could not read this bill. It stays on this counter; ask the owner to record it by hand." };
  const sale = parsed.data;
  if (sale.shopId !== String(sender.shopId)) return { operationId, status: "rejected", message: "This bill belongs to another shop." };
  await ensureOfflineIndexes();

  const grant = readGrant(sale.grant);
  const device = (await OfflineDevice.findOne({ _id: sale.deviceId, shopId: sender.shopId }).lean()) as OfflineDeviceDoc | null;
  const genuine = Boolean(grant && device && grant.device === sale.deviceId && grant.user === sale.userId && grant.shop === sale.shopId && grant.branch === sale.branchId && String(device.userId) === sale.userId);
  const own = sale.userId === sender.userId;
  // Someone who is not a member may only hand in bills this server had authorized them to make.
  if (!sender.ctx && !(own && genuine)) return { operationId, status: "rejected", message: "You do not have access to this shop." };
  // Another person's bills can be handed in by the owner, and always go to review.
  if (!own && sender.ctx?.role !== "owner") return { operationId, status: "rejected", message: `Only ${sale.cashierName || "the person who made this bill"} or the owner can send it.` };

  const hash = contentHash(sale);
  const pairs = sale.lines.reduce((s, l) => s + l.quantity, 0);
  const key = { shopId: sender.shopId, operationId: sale.operationId };
  try {
    await OfflineOperation.updateOne(
      key,
      {
        $setOnInsert: {
          ...key, reference: sale.reference, type: "sale", deviceId: oid(sale.deviceId), branchId: oid(sale.branchId), userId: oid(sale.userId), cashierName: sale.cashierName, payload: sale, contentHash: hash,
          totalPaise: sale.totalPaise, pairs, soldAt: new Date(sale.soldAt), status: "received", history: [event(sender.name, "received")], submittedBy: oid(sender.userId),
        },
      },
      { upsert: true },
    );
  } catch (error) {
    if (!isDuplicate(error)) throw error;
  }
  const op = (await OfflineOperation.findOne(key).lean()) as OfflineOperationDoc;
  if (op.contentHash !== hash) return { operationId, status: "review", reason: "contents_differ", message: "The server already has a bill with this id and different contents. The owner must look at both." };
  if (op.status !== "received") return resultOf(op);
  if (device) await OfflineDevice.updateOne({ _id: device._id }, { $max: { lastSequence: sale.sequence }, lastSyncAt: new Date(), lastSeenAt: new Date() });
  fault("received");

  const extra: ReviewReason[] = [...(genuine ? [] : (["bad_signature"] as const)), ...(own ? [] : (["other_user"] as const)), ...(sender.ctx ? [] : (["access_revoked"] as const))];
  if (!sender.ctx) return toReview(op, extra, "The person who made this bill no longer has access to the shop.", sender.name);
  return settleBill(sender.ctx, op, { by: sender.name, extra, accept: false });
}

async function toReview(op: OfflineOperationDoc, reasons: ReviewReason[], message: string, by: string): Promise<SyncResult> {
  const list = [...new Set(reasons)];
  const saved = (await OfflineOperation.findOneAndUpdate(
    { _id: op._id, status: { $in: ["received", "review"] } },
    { $set: { status: "review", reasons: list, message }, ...(op.status === "review" && op.message === message ? {} : { $push: { history: event(by, "sent to review", message) } }) },
    { returnDocument: "after" },
  ).lean()) as OfflineOperationDoc | null;
  return resultOf(saved ?? ((await OfflineOperation.findById(op._id).lean()) as OfflineOperationDoc));
}

type Found = { reasons: ReviewReason[]; message: string; remarks: string[] };

/**
 * Checks a bill and posts it. `accept` is an owner's or manager's decision to
 * record it in spite of the reasons they were shown; reasons that cannot be
 * accepted still stop it.
 */
export async function settleBill(ctx: WorkspaceContext, op: OfflineOperationDoc, o: { by: string; extra?: ReviewReason[]; accept: boolean }): Promise<SyncResult> {
  const sale = op.payload;
  const found: Found = { reasons: [...(o.extra ?? [])], message: "", remarks: [] };
  const flag = (reason: ReviewReason, message: string) => {
    found.reasons.push(reason);
    found.message ||= message;
  };
  if (found.reasons.length) found.message = `${REVIEW_REASONS[found.reasons[0]].label}.`;

  const signer = itemSigner(sale.shopId);
  const grant = readGrant(sale.grant);
  const stamp = readStamp(sale.stamp);
  const signed = grant && stamp && stamp.shop === sale.shopId && stamp.device === sale.deviceId && stamp.branch === sale.branchId && stamp.user === sale.userId && sale.lines.every((l) => signer.check(l.item, l.sig));
  if (!signed) return toReview(op, ["bad_signature", ...found.reasons], "The prices or the authorization on this bill could not be verified.", o.by);

  // --- The bill itself, worked out again from what this server had signed ---
  const items: ResolvedCart["items"] = sale.lines.map((l) => ({
    ...l.item, variantId: oid(l.item.variantId), productId: oid(l.item.productId), status: "ok", purchasePricePaise: 0, available: 0, lowStockThreshold: 2, quantity: l.quantity, unitPricePaise: l.unitPricePaise ?? l.item.pricePaise,
  }));
  const supply = supplyTypeOf(stamp.chargesGst, stamp.state, sale.placeOfSupply);
  const { lines: amounts, totals } = priceSale({ lines: items.map((s, i) => ({ quantity: s.quantity, unitPricePaise: s.unitPricePaise, discount: sale.lines[i].discount, gstRate: s.gstRate })), billDiscount: sale.billDiscount, taxMode: stamp.taxMode, supplyType: supply, roundOff: stamp.roundOff });
  const paid = settle(sale.payments.map((p) => ({ method: p.method, amount: p.amountPaise, received: p.receivedPaise, reference: p.reference })), sale.totalPaise, sale.confirmed);
  if (totals.totalPaise !== sale.totalPaise || !paid.ok) {
    return toReview(op, ["total_mismatch", ...found.reasons], paid.ok ? `The customer paid ${formatPaise(sale.totalPaise)}, but the items come to ${formatPaise(totals.totalPaise)}.` : `The payment does not match the bill: ${paid.message}`, o.by);
  }
  if (await OfflineOperation.exists({ shopId: op.shopId, reference: op.reference, _id: { $ne: op._id }, createdAt: { $lte: op.createdAt } })) return toReview(op, ["reference_used", ...found.reasons], `Another bill already uses the reference ${op.reference}.`, o.by);

  // --- Whether it was allowed ---
  const [settings, device, sellables, changedAt] = await Promise.all([
    offlineSettings(ctx.shop.id),
    OfflineDevice.findOne({ _id: op.deviceId, shopId: ctx.shop.id }).lean() as Promise<OfflineDeviceDoc | null>,
    loadSellables(ctx, sale.branchId, items.map((i) => i.variantId), op.deviceId),
    lastChanges(ctx, sale),
  ]);
  const received = op.createdAt.getTime();
  const branch = ctx.branches.find((b) => b.id === sale.branchId);
  const mine = sale.userId === ctx.userId;
  if (!branch && mine) flag("access_revoked", "You no longer work at the branch where this bill was made.");
  if (branch?.status === "inactive") flag("branch_inactive", `${branch.name} is closed. Open the branch again to record this bill.`);
  if (mine && !(can(ctx, "offline.use") && can(ctx, "billing.operate"))) flag("access_revoked", "This person may no longer bill offline.");
  if (device?.status === "revoked") flag("device_revoked", "This counter was revoked.");
  if (!settings.enabled && sale.soldAt > settings.changedAt) flag("offline_disabled", "Offline billing was already turned off when this bill was made.");
  if (sale.soldAt > received + CLOCK_SLACK_MS || stamp.at > sale.soldAt + CLOCK_SLACK_MS) flag("clock_wrong", "The time on this bill cannot be right.");
  if (sale.soldAt < grant.iat - CLOCK_SLACK_MS || sale.soldAt > grant.exp + CLOCK_SLACK_MS) flag("authorization_expired", "This bill was made outside the time this counter was authorized for.");
  if (sale.soldAt - stamp.at > grant.maxCacheHours * 3_600_000 + CLOCK_SLACK_MS) flag("data_too_old", "This counter's product data was older than the shop allows.");
  const outside = sale.payments.find((p) => !grant.methods.includes(p.method));
  if (outside) flag("payment_not_allowed", "This payment method was not allowed offline.");

  for (const [i, s] of items.entries()) {
    const label = `${s.articleNumber}, ${s.colour}, size ${s.size}`;
    const now = sellables.get(String(s.variantId));
    if (!now) flag("product_archived", `${label} was deleted from the shop's products.`);
    else if (now.status !== "ok") flag("product_archived", `${label} is archived or inactive.`);
    else if (differs(now, s)) {
      // Older than the product's last change: the counter could not have known. Otherwise it had been told.
      if ((changedAt.get(String(s.variantId)) ?? 0) > stamp.at) found.remarks.push(`${label} was sold at the price before a later change (${formatPaise(s.pricePaise)}, now ${formatPaise(now.pricePaise)}).`);
      else flag("price_mismatch", `${label} was billed from a price of ${formatPaise(s.pricePaise)}; the shop's price is ${formatPaise(now.pricePaise)}.`);
    }
    if (now) Object.assign(items[i], { purchasePricePaise: now.purchasePricePaise, lowStockThreshold: now.lowStockThreshold });
  }
  const held = sale.heldBillId ? await findHeld(ctx, sale.heldBillId) : null;
  const cart = { lines: sale.lines.map((l) => ({ variantId: l.item.variantId, quantity: l.quantity, unitPricePaise: l.unitPricePaise, discount: l.discount })), billDiscount: sale.billDiscount, customerId: "", placeOfSupply: "", notes: "" };
  const discountBp = effectiveDiscountBp(items.map((s, i) => ({ listPaise: s.pricePaise, quantity: s.quantity, netPaise: amounts[i].grossPaise - amounts[i].discountPaise - amounts[i].billDiscountPaise })));
  const approved = held?.approval.status === "approved" && discountBp <= held.approval.discountBp && cartFingerprint(held.cart) === cartFingerprint(cart);
  if (!approved && items.some((s) => s.unitPricePaise !== s.pricePaise) && !stamp.canChangePrice) flag("price_not_allowed", "A price was changed by someone who may not change prices.");
  else if (items.some((s) => s.mrpPaise > 0 && s.unitPricePaise > s.mrpPaise) || aboveMrp(items, items.map((s) => s.quantity), amounts)) flag("price_not_allowed", "A pair was sold above its MRP.");
  if (!approved && discountBp > stamp.discountLimitBp) flag("discount_over_limit", `The discount is ${discountBp / 100}%; this person's limit was ${stamp.discountLimitBp / 100}%.`);

  const blocking = found.reasons.filter((r) => !o.accept || !REVIEW_REASONS[r].accept);
  if (found.remarks.length) await OfflineOperation.updateOne({ _id: op._id }, { remarks: found.remarks });
  if (blocking.length) return toReview(op, found.reasons, found.message, o.by);

  // Taken for posting, so nobody can close the bill in the same moment.
  const taken = await OfflineOperation.findOneAndUpdate({ _id: op._id, status: { $in: ["received", "review"] } }, { status: "received", updatedAt: new Date() }).lean();
  if (!taken) return resultOf((await OfflineOperation.findById(op._id).lean()) as OfflineOperationDoc);

  // --- Posting, through the same engine as every other bill ---
  const by = mine ? { id: sale.userId, name: sale.cashierName } : { id: ctx.userId, name: o.by };
  const outcome = await runSaleOperation(ctx, { kind: "sale", key: sale.heldBillId ? `held:${sale.heldBillId}` : `sale:${sale.operationId}`, requestKey: sale.operationId, actorName: by.name }, async () => {
    const [customer, costs] = await Promise.all([offlineCustomer(ctx, sale), unitCosts(ctx, items, stamp.chargesGst)]);
    return saleRecords(ctx, {
      date: todayIn(stamp.timeZone, new Date(sale.soldAt)),
      documentType: stamp.documentType,
      taxMode: stamp.taxMode,
      supplyType: supply,
      placeOfSupply: sale.placeOfSupply || stamp.state,
      branch: branch ?? { id: sale.branchId, name: stamp.seller.branchName },
      seller: stamp.seller,
      customer,
      cashier: { id: sale.userId, name: sale.cashierName },
      recordedBy: by,
      items,
      amounts,
      totals,
      discounts: sale.lines.map((l) => l.discount),
      billDiscount: sale.billDiscount,
      costs,
      payments: paid.payments,
      approvedBy: approved ? held!.approval.byName : o.accept ? o.by : "",
      notes: sale.notes,
      heldBillId: held?._id ?? null,
      holder: device?._id ?? null,
      offline: { reference: sale.reference, operationId: sale.operationId, deviceId: op.deviceId, deviceName: device?.name ?? "", soldAt: new Date(sale.soldAt) },
    });
  });
  if (!outcome.ok) {
    if (outcome.reason === "stock") return toReview(op, ["insufficient_stock", ...found.reasons], outcome.message, o.by);
    if (outcome.reason === "already_billed") return toReview(op, ["already_billed", ...found.reasons], outcome.message, o.by);
    return { operationId: op.operationId, status: "retry", message: outcome.message };
  }
  if (outcome.replayed) {
    // Billed before: by an earlier upload, or online with the answer lost. It must be this very bill.
    const saved = await Sale.findOne({ _id: outcome.id, shopId: ctx.shop.id }).select("lines.variantId lines.quantity lines.payablePaise totals.totalPaise").lean();
    const same = saved?.totals.totalPaise === sale.totalPaise && saved.lines.length === sale.lines.length && saved.lines.every((l) => sale.lines.some((x) => x.item.variantId === String(l.variantId) && x.quantity === l.quantity));
    if (!same) return toReview(op, ["contents_differ"], `This bill was already recorded online as ${outcome.number}, with different contents.`, o.by);
  }
  fault("posted");
  const done = (await OfflineOperation.findOneAndUpdate(
    { _id: op._id, status: { $in: ["received", "review"] } },
    { $set: { status: "synced", saleId: oid(outcome.id), saleNumber: outcome.number, syncedAt: new Date(), message: "" }, $push: { history: event(o.by, o.accept ? "accepted" : "recorded", outcome.number) } },
    { returnDocument: "after" },
  ).lean()) as OfflineOperationDoc | null;
  return resultOf(done ?? ((await OfflineOperation.findById(op._id).lean()) as OfflineOperationDoc));
}

const differs = (now: Sellable, then: ResolvedCart["items"][number]) => now.pricePaise !== then.pricePaise || now.mrpPaise !== then.mrpPaise || now.gstRate !== then.gstRate || now.hsnCode !== then.hsnCode;

/** When each size, or its product, was last edited. */
async function lastChanges(ctx: WorkspaceContext, sale: OfflineSale) {
  const [variants, products] = await Promise.all([
    ProductVariant.find({ shopId: ctx.shop.id, _id: { $in: sale.lines.map((l) => oid(l.item.variantId)) } }).select("updatedAt productId").lean() as unknown as Promise<{ _id: Types.ObjectId; productId: Types.ObjectId; updatedAt: Date }[]>,
    Product.find({ shopId: ctx.shop.id, _id: { $in: sale.lines.map((l) => oid(l.item.productId)) } }).select("updatedAt").lean() as unknown as Promise<{ _id: Types.ObjectId; updatedAt: Date }[]>,
  ]);
  return new Map(variants.map((v) => [String(v._id), Math.max(v.updatedAt.getTime(), products.find((p) => String(p._id) === String(v.productId))?.updatedAt.getTime() ?? 0)]));
}

/** The customer on the bill: a known one, one with the same mobile number, or a new record. */
async function offlineCustomer(ctx: WorkspaceContext, sale: OfflineSale) {
  if (!sale.customer) return null;
  if (sale.customer.id) {
    const known = await customerSnapshot(ctx, sale.customer.id);
    if (known) return known;
  }
  const { name, mobile } = sale.customer;
  // An existing customer with this number is found, not changed.
  const made = await createCustomer(ctx, { name, mobile, email: "", address: "", gstin: "", notes: "" });
  return made.id ? customerSnapshot(ctx, made.id) : null;
}

/** What became of bills this person sent earlier, such as ones an owner has decided since. */
export async function statusOf(sender: Sender, ids: string[]): Promise<SyncResult[]> {
  if (!ids.length) return [];
  const own = sender.ctx?.role === "owner" ? {} : { userId: oid(sender.userId) };
  const rows = (await OfflineOperation.find({ shopId: sender.shopId, operationId: { $in: ids.slice(0, 200) }, ...own }).select("operationId status saleId saleNumber syncedAt reasons message").lean()) as OfflineOperationDoc[];
  return ids.map((id) => {
    const op = rows.find((r) => r.operationId === id);
    return op ? resultOf(op) : { operationId: id, status: "unknown" };
  });
}
