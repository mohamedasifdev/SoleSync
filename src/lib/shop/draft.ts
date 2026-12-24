import "server-only";
import { connectDB } from "@/lib/db";
import { cloudinaryConfigured } from "@/lib/cloudinary";
import { OnboardingDraft } from "@/models/OnboardingDraft";

/** What the wizard needs to resume. Only the user's own draft is ever loaded. */
export type DraftView = {
  step: number;
  completedStep: number;
  business: Record<string, string> | null;
  address: Record<string, string> | null;
  branding: Record<string, string> | null;
  preferences: Record<string, string> | null;
  logoUrl: string | null;
  uploadsEnabled: boolean;
};

export async function loadDraft(userId: string): Promise<DraftView> {
  await connectDB();
  const d = await OnboardingDraft.findOne({ userId }).lean();
  return {
    step: d?.step ?? 1,
    completedStep: d?.completedStep ?? 0,
    business: (d?.business as Record<string, string> | null) ?? null,
    address: (d?.address as Record<string, string> | null) ?? null,
    branding: (d?.branding as Record<string, string> | null) ?? null,
    preferences: (d?.preferences as Record<string, string> | null) ?? null,
    logoUrl: d?.logo?.url ?? null,
    uploadsEnabled: cloudinaryConfigured(),
  };
}
