import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { destinationAfterSignIn, safeCallbackUrl } from "@/lib/auth/redirects";

/**
 * Post-authentication router. Every successful sign-in (email or Google)
 * lands here and is sent on according to onboarding status. A safe
 * callbackUrl is honoured once onboarding is done.
 */
export async function GET(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.redirect(new URL("/login", request.nextUrl));
  }

  const onboarded = session.user.onboarded;
  const callback = safeCallbackUrl(request.nextUrl.searchParams.get("callbackUrl"));
  const target = destinationAfterSignIn(onboarded, callback);
  return NextResponse.redirect(new URL(target, request.nextUrl));
}
