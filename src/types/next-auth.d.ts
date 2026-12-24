import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      onboarded: boolean;
    } & DefaultSession["user"];
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    uid?: string;
    /** sessionVersion the token was issued with. */
    sv?: number;
    onboarded?: boolean;
    /** Absolute end of this session, in seconds (depends on "Remember me"). */
    sessionExpiresAt?: number;
    /** Last database re-check, in seconds. */
    checkedAt?: number;
  }
}
