/** Where a signed-in user belongs, based on onboarding status. */
export function homeFor(onboarded: boolean) {
  return onboarded ? "/workspace" : "/onboarding";
}

/**
 * Accepts only same-site relative paths, so a crafted ?callbackUrl= cannot
 * send users to another site after login (open redirect).
 */
export function safeCallbackUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 512) return null;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return null;
  if (/[\r\n\t]/.test(value)) return null;
  // Never bounce back into the auth pages themselves.
  if (/^\/(login|signup|forgot-password|reset-password|verify-email|link-account|auth|api)(\/|\?|$)/.test(value)) {
    return null;
  }
  return value;
}
