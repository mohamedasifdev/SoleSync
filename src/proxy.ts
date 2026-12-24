import { NextResponse } from "next/server";
import { auth } from "@/auth";

/**
 * Optimistic route guard. It reads the session cookie (and, through the jwt
 * callback, re-checks revocation at most once a minute) to redirect early.
 * Every protected page and every server action still verifies the session
 * itself. This is a first gate, not the only one.
 */

const PROTECTED = ["/onboarding", "/dashboard", "/workspace", "/w", "/admin"];
/** Pages a signed-in user has no reason to see. */
const GUEST_ONLY = ["/login", "/signup", "/forgot-password"];

const matches = (path: string, list: string[]) => list.some((p) => path === p || path.startsWith(`${p}/`));

export default auth((req) => {
  const { pathname, search } = req.nextUrl;
  const signedIn = Boolean(req.auth?.user?.id);

  if (matches(pathname, PROTECTED) && !signedIn) {
    const url = new URL("/login", req.nextUrl);
    url.searchParams.set("callbackUrl", `${pathname}${search}`);
    return NextResponse.redirect(url);
  }

  if (matches(pathname, GUEST_ONLY) && signedIn) {
    return NextResponse.redirect(new URL("/auth/continue", req.nextUrl));
  }

  return NextResponse.next();
});

export const config = {
  matcher: ["/onboarding/:path*", "/dashboard/:path*", "/workspace/:path*", "/w/:path*", "/admin/:path*", "/login", "/signup", "/forgot-password"],
};
