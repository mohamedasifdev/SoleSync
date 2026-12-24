import "server-only";
import mongoose, { type ClientSession, type Types } from "mongoose";
import { connectDB } from "@/lib/db";
import { Branch } from "@/models/Branch";
import { OnboardingDraft } from "@/models/OnboardingDraft";
import { Shop } from "@/models/Shop";
import { ShopMembership } from "@/models/ShopMembership";
import { User } from "@/models/User";
import { newShopCode, slugify, slugSuffix } from "./slug";
import type { Address, Branding, Business, Preferences } from "./validation";

export type WorkspaceInput = {
  business: Business;
  address: Address;
  branding: Branding;
  preferences: Preferences;
  logo: { url: string; publicId: string; width?: number | null; height?: number | null } | null;
};

const isDuplicateKey = (e: unknown): e is { code: number; keyPattern?: Record<string, unknown> } =>
  typeof e === "object" && e !== null && (e as { code?: number }).code === 11000;

let transactionsSupported: boolean | null = null;

/** Replica sets and sharded clusters (e.g. MongoDB Atlas) support transactions; standalone servers do not. */
async function supportsTransactions() {
  if (transactionsSupported !== null) return transactionsSupported;
  try {
    const hello = await mongoose.connection.db!.admin().command({ hello: 1 });
    transactionsSupported = Boolean(hello.setName) || hello.msg === "isdbgrid";
  } catch {
    transactionsSupported = false;
  }
  return transactionsSupported;
}

/**
 * Creates the shop, its main branch and the owner's membership.
 *
 * Every step is idempotent and guarded by a unique index (Shop.ownerId,
 * one main Branch per shop, one membership per shop and user), so the whole
 * operation is safe to retry: a double submit, a second tab or a crash
 * halfway through cannot produce a duplicate shop, and a retry finishes an
 * incomplete one. Where the database supports it (Atlas, replica sets), it
 * also runs inside a transaction so the records appear together.
 */
export async function createWorkspace(userId: string, input: WorkspaceInput): Promise<{ slug: string; created: boolean }> {
  await connectDB();
  const ownerId = new mongoose.Types.ObjectId(userId);

  const run = (session?: ClientSession) => createSteps(ownerId, input, session);

  if (await supportsTransactions()) {
    // A duplicate-key error aborts a transaction, so instead of continuing
    // inside it, retry the whole transaction: the retry sees the winner's shop.
    for (let attempt = 1; ; attempt++) {
      const session = await mongoose.startSession();
      try {
        let result!: { slug: string; created: boolean };
        await session.withTransaction(async () => {
          result = await run(session);
        });
        return result;
      } catch (error) {
        if (!isDuplicateKey(error) || attempt >= 3) throw error;
      } finally {
        await session.endSession();
      }
    }
  }
  return run();
}

async function createSteps(ownerId: Types.ObjectId, input: WorkspaceInput, session?: ClientSession) {
  const opts = session ? { session } : {};

  // 1. Shop (one per owner). A unique index on ownerId settles races.
  let shop = await Shop.findOne({ ownerId }, null, opts);
  const created = !shop;
  if (!shop) {
    const base = slugify(input.branding.displayName || input.business.shopName);
    for (let attempt = 0; attempt < 6 && !shop; attempt++) {
      const slug = attempt === 0 ? base : `${base}-${slugSuffix()}`;
      try {
        const [doc] = await Shop.create(
          [
            {
              shopCode: newShopCode(),
              slug,
              ownerId,
              business: {
                shopName: input.business.shopName,
                ownerName: input.business.ownerName,
                email: input.business.businessEmail,
                mobile: input.business.mobile,
                businessType: input.business.businessType,
                gstStatus: input.business.gstStatus,
                gstin: input.business.gstin,
              },
              address: input.address,
              branding: {
                displayName: input.branding.displayName,
                accentColor: input.branding.accentColor,
                logo: input.logo,
              },
              preferences: {
                language: input.preferences.language,
                currency: input.preferences.currency,
                timezone: input.preferences.timezone,
                upiId: input.preferences.upiId,
                branchMode: input.preferences.branchMode,
              },
              onboardingStatus: "in_progress",
            },
          ],
          opts,
        );
        shop = doc;
      } catch (error) {
        // Inside a transaction the error has aborted it: let the caller retry.
        if (session || !isDuplicateKey(error)) throw error;
        if (error.keyPattern?.ownerId) {
          // Another request created this owner's shop first: continue with it.
          shop = await Shop.findOne({ ownerId }, null, opts);
        }
        // slug or shopCode collision: loop with a new suffix / code.
      }
    }
    if (!shop) throw new Error("Could not allocate a unique workspace address");
  }

  // 2. Main branch (unique per shop).
  await upsertIgnoringDuplicates(session, () =>
    Branch.updateOne(
      { shopId: shop._id, isMain: true },
      {
        $setOnInsert: {
          shopId: shop._id,
          isMain: true,
          name: input.preferences.mainBranchName,
          code: "MAIN",
          address: input.address,
        },
      },
      { upsert: true, ...opts },
    ),
  );

  // 3. Owner membership (unique per shop and user).
  await upsertIgnoringDuplicates(session, () =>
    ShopMembership.updateOne(
      { shopId: shop._id, userId: ownerId },
      { $setOnInsert: { shopId: shop._id, userId: ownerId, role: "owner", status: "active" } },
      { upsert: true, ...opts },
    ),
  );

  // 4. Mark complete, then the account, then drop the draft.
  if (shop.onboardingStatus !== "completed") {
    await Shop.updateOne({ _id: shop._id }, { onboardingStatus: "completed" }, opts);
  }
  await User.updateOne({ _id: ownerId }, { onboardingCompleted: true }, opts);
  await OnboardingDraft.deleteOne({ userId: ownerId }, opts);

  return { slug: shop.slug, created };
}

/** Concurrent upserts on a unique key can race; the loser's duplicate-key error means the record exists. */
async function upsertIgnoringDuplicates(session: ClientSession | undefined, op: () => Promise<unknown>) {
  try {
    await op();
  } catch (error) {
    if (session || !isDuplicateKey(error)) throw error;
  }
}

// ---------------------------------------------------------------------------
// Access: every read is scoped to the signed-in user's own memberships.
// Per-workspace authorization lives in src/lib/rbac/context.ts.
// ---------------------------------------------------------------------------

export type WorkspaceSummary = {
  slug: string;
  displayName: string;
  accentColor: string;
  logoUrl: string | null;
  role: "owner" | "manager" | "staff";
};

/** Every workspace the user can open: active membership, completed and active shop. */
export async function listUserWorkspaces(userId: string): Promise<WorkspaceSummary[]> {
  await connectDB();
  const memberships = await ShopMembership.find({ userId, status: "active" }).select("shopId role").lean();
  if (memberships.length === 0) return [];
  const shops = await Shop.find({
    _id: { $in: memberships.map((m) => m.shopId) },
    onboardingStatus: "completed",
    status: { $ne: "suspended" },
  })
    .select("slug branding")
    .sort({ createdAt: 1 })
    .lean();
  const roleOf = new Map(memberships.map((m) => [String(m.shopId), m.role]));
  return shops.map((shop) => ({
    slug: shop.slug,
    displayName: shop.branding?.displayName ?? shop.slug,
    accentColor: shop.branding?.accentColor ?? "",
    logoUrl: shop.branding?.logo?.url ?? null,
    role: roleOf.get(String(shop._id)) as WorkspaceSummary["role"],
  }));
}

/** The first workspace the user can open, if any. */
export async function findUserWorkspace(userId: string) {
  const [first] = await listUserWorkspaces(userId);
  return first ? { slug: first.slug } : null;
}

/** The shop this user created (one per owner), whatever its status. */
export async function findOwnedWorkspace(userId: string) {
  await connectDB();
  const shop = await Shop.findOne({ ownerId: userId, onboardingStatus: "completed" }).select("slug").lean();
  return shop ? { slug: shop.slug } : null;
}
