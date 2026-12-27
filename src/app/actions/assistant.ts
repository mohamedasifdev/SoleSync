"use server";

import { refresh } from "next/cache";
import { saveAiSettings } from "@/lib/ai/save-settings";
import { aiSettingsSchema } from "@/lib/ai/settings";
import { authorize } from "@/lib/rbac/context";

export type AssistantResult = { ok: boolean; message: string; fieldErrors?: Record<string, string | undefined> };

export async function saveAiSettingsAction(slug: string, input: unknown): Promise<AssistantResult> {
  try {
    const auth = await authorize(slug, "ai.manage");
    if (!auth.ok) return { ok: false, message: auth.message };
    const parsed = aiSettingsSchema.safeParse(input);
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0] ?? "form")] ??= issue.message;
      return { ok: false, fieldErrors, message: parsed.error.issues[0]?.message ?? "Check the highlighted fields." };
    }
    const r = await saveAiSettings(auth.ctx, parsed.data);
    refresh();
    return r;
  } catch (error) {
    console.error("[assistant settings]", error);
    return { ok: false, message: "Something went wrong while saving. Try again." };
  }
}
