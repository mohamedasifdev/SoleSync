"use server";

import { redirect } from "next/navigation";
import { activeUserId } from "@/lib/rbac/context";
import { connectDB } from "@/lib/db";
import { cloudinaryConfigured, deleteAsset, describeCloudinaryError, uploadShopLogo, type CloudinaryFailure } from "@/lib/cloudinary";
import { rateLimit, retryMessage } from "@/lib/auth/rate-limit";
import { checkLogo } from "@/lib/shop/logo";
import {
  STEP_SCHEMAS,
  addressSchema,
  brandingSchema,
  businessSchema,
  fieldErrors,
  preferencesSchema,
  type FieldErrors,
} from "@/lib/shop/validation";
import { createWorkspace, findOwnedWorkspace } from "@/lib/shop/workspace";
import { OnboardingDraft } from "@/models/OnboardingDraft";

export type StepResult = { ok: true; nextStep: number; values: Record<string, string> } | { ok: false; fieldErrors?: FieldErrors; message?: string };
export type LogoResult = { ok: true; logoUrl: string | null } | { ok: false; message: string };
export type CompleteResult = { ok: false; message: string; step?: number };

const STEP_KEYS = { 1: "business", 2: "address", 3: "branding", 4: "preferences" } as const;
const FAILED = "Something went wrong on our side. Your answers are saved; please try again.";

/** Every action re-reads the session itself; nothing trusts a user or shop id from the client. */
async function currentUserId() {
  const id = await activeUserId();
  if (!id) redirect("/login?callbackUrl=%2Fonboarding");
  return id;
}

/** Owners who already have their shop are sent to it instead of registering again. */
async function redirectIfWorkspaceExists(userId: string) {
  const existing = await findOwnedWorkspace(userId);
  if (existing) redirect(`/w/${existing.slug}`);
}

export async function saveStepAction(step: number, values: unknown): Promise<StepResult> {
  const userId = await currentUserId();
  if (step !== 1 && step !== 2 && step !== 3 && step !== 4) return { ok: false, message: "Unknown step." };

  const parsed = STEP_SCHEMAS[step].safeParse(values);
  if (!parsed.success) return { ok: false, fieldErrors: fieldErrors(parsed.error) };

  let nextStep: number;
  try {
    await connectDB();
    await redirectIfWorkspaceExists(userId);
    const draft = await OnboardingDraft.findOne({ userId }).select("completedStep").lean();
    const completed = draft?.completedStep ?? 0;
    // Steps are filled in order; a later step cannot be saved before earlier ones.
    if (step > completed + 1) return { ok: false, message: "Complete the earlier steps first." };

    const completedStep = Math.max(completed, step);
    // Once every step is filled in, an edit returns straight to the review.
    nextStep = completedStep >= 4 ? 5 : step + 1;
    await OnboardingDraft.updateOne(
      { userId },
      {
        $set: { [STEP_KEYS[step]]: parsed.data, step: nextStep, completedStep, expiresAt: new Date(Date.now() + 30 * 864e5) },
        $setOnInsert: { userId },
      },
      { upsert: true },
    );
  } catch (error) {
    if (isRedirect(error)) throw error;
    console.error("[onboarding] save step failed", error);
    return { ok: false, message: FAILED };
  }
  return { ok: true, nextStep, values: parsed.data as Record<string, string> };
}

/** Remembers which step to resume on (Previous / Edit). Never moves past the furthest valid step. */
export async function setStepAction(step: number) {
  const userId = await currentUserId();
  if (!Number.isInteger(step) || step < 1 || step > 5) return;
  await connectDB();
  const draft = await OnboardingDraft.findOne({ userId }).select("completedStep").lean();
  if (!draft) return;
  await OnboardingDraft.updateOne({ userId }, { step: Math.min(step, draft.completedStep + 1) });
}

const LOGO_UPLOAD_MESSAGES: Record<CloudinaryFailure, string> = {
  permission:
    "Logo upload is not allowed by this server's image storage settings. Continue without a logo for now; the server admin needs to fix the Cloudinary API key permissions.",
  auth: "Logo upload is not set up correctly on this server. Continue without a logo for now; the server admin needs to check the Cloudinary credentials.",
  rejected: "This image could not be processed. Try a different PNG, JPG or WebP file.",
  unavailable: "The image service did not respond. Try again in a moment, or continue without a logo.",
  unknown: "The logo could not be uploaded. Try again, or continue without one.",
};

export async function uploadLogoAction(formData: FormData): Promise<LogoResult> {
  const userId = await currentUserId();
  try {
    await connectDB();
    const limit = await rateLimit("logo-upload");
    if (!limit.ok) return { ok: false, message: retryMessage(limit.retryAfterSeconds) };

    // Validate first, so bad files are rejected even before storage is configured.
    const check = await checkLogo(formData.get("logo"));
    if (!check.ok) return { ok: false, message: check.error };

    if (!cloudinaryConfigured()) {
      return {
        ok: false,
        message: "Logo upload is not set up on this server yet. Your shop will use its initials for now; you can add a logo later.",
      };
    }

    let uploaded: Awaited<ReturnType<typeof uploadShopLogo>>;
    try {
      uploaded = await uploadShopLogo(check.bytes, userId);
    } catch (error) {
      const { kind, log } = describeCloudinaryError(error);
      console.error(`[onboarding] logo upload to Cloudinary failed: ${log}`);
      return { ok: false, message: LOGO_UPLOAD_MESSAGES[kind] };
    }

    const previous = await OnboardingDraft.findOneAndUpdate(
      { userId },
      {
        $set: { logo: { url: uploaded.secure_url, publicId: uploaded.public_id, width: uploaded.width, height: uploaded.height } },
        $setOnInsert: { userId },
      },
      { upsert: true },
    ).lean();
    if (previous?.logo?.publicId) await deleteAsset(previous.logo.publicId).catch((e) => console.error(`[onboarding] old logo cleanup failed: ${describeCloudinaryError(e).log}`));
    return { ok: true, logoUrl: uploaded.secure_url };
  } catch (error) {
    console.error("[onboarding] logo upload failed:", error instanceof Error ? `${error.name}: ${error.message}` : describeCloudinaryError(error).log);
    return { ok: false, message: "The logo could not be saved. Try again, or continue without one." };
  }
}

export async function removeLogoAction(): Promise<LogoResult> {
  const userId = await currentUserId();
  try {
    await connectDB();
    const previous = await OnboardingDraft.findOneAndUpdate({ userId }, { $set: { logo: null } }).lean();
    if (previous?.logo?.publicId) await deleteAsset(previous.logo.publicId).catch((e) => console.error(`[onboarding] old logo cleanup failed: ${describeCloudinaryError(e).log}`));
    return { ok: true, logoUrl: null };
  } catch (error) {
    console.error("[onboarding] logo removal failed", error);
    return { ok: false, message: "The logo could not be removed. Try again." };
  }
}

export async function completeSetupAction(): Promise<CompleteResult> {
  const userId = await currentUserId();
  let slug: string;
  try {
    await connectDB();
    await redirectIfWorkspaceExists(userId);

    const draft = await OnboardingDraft.findOne({ userId }).lean();
    if (!draft || draft.completedStep < 4) return { ok: false, message: "Complete every step before creating your workspace.", step: (draft?.completedStep ?? 0) + 1 };

    // Re-validate everything on the server, exactly as stored.
    const checks = [
      [1, businessSchema.safeParse(draft.business)],
      [2, addressSchema.safeParse(draft.address)],
      [3, brandingSchema.safeParse(draft.branding)],
      [4, preferencesSchema.safeParse(draft.preferences)],
    ] as const;
    const invalid = checks.find(([, r]) => !r.success);
    if (invalid) return { ok: false, message: "Some answers need another look.", step: invalid[0] };

    const [business, address, branding, preferences] = checks.map(([, r]) => r.data) as [
      ReturnType<typeof businessSchema.parse>,
      ReturnType<typeof addressSchema.parse>,
      ReturnType<typeof brandingSchema.parse>,
      ReturnType<typeof preferencesSchema.parse>,
    ];

    ({ slug } = await createWorkspace(userId, {
      business,
      address,
      branding,
      preferences,
      logo: draft.logo?.url && draft.logo.publicId ? { url: draft.logo.url, publicId: draft.logo.publicId, width: draft.logo.width, height: draft.logo.height } : null,
    }));
  } catch (error) {
    if (isRedirect(error)) throw error;
    console.error("[onboarding] workspace creation failed", error);
    return { ok: false, message: "Your workspace could not be created. Your answers are saved; please try again." };
  }
  redirect(`/w/${slug}?welcome=1`);
}

function isRedirect(error: unknown) {
  return typeof error === "object" && error !== null && "digest" in error && String((error as { digest: unknown }).digest).startsWith("NEXT_REDIRECT");
}
