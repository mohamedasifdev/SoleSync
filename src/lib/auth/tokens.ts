import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { Types } from "mongoose";
import { AuthToken, type TokenType } from "@/models/AuthToken";

const LIFETIME_MS: Record<TokenType, number> = {
  "verify-email": 24 * 60 * 60 * 1000,
  "reset-password": 60 * 60 * 1000,
  "link-google": 15 * 60 * 1000,
};

export const TOKEN_LIFETIME_LABEL: Record<TokenType, string> = {
  "verify-email": "24 hours",
  "reset-password": "1 hour",
  "link-google": "15 minutes",
};

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Issues a new token and returns the raw value (only ever sent to the user).
 * Earlier tokens of the same type for the user are revoked, so only the
 * latest link works.
 */
export async function issueToken(
  userId: Types.ObjectId,
  type: TokenType,
  google?: { id: string; name?: string | null; image?: string | null },
) {
  const raw = randomBytes(32).toString("base64url");
  await AuthToken.deleteMany({ userId, type });
  await AuthToken.create({
    tokenHash: hashToken(raw),
    type,
    userId,
    google,
    expiresAt: new Date(Date.now() + LIFETIME_MS[type]),
  });
  return raw;
}

/** Looks up a live token without using it. */
export async function findToken(raw: string, type: TokenType) {
  const token = await AuthToken.findOne({ tokenHash: hashToken(raw), type });
  if (!token || token.expiresAt.getTime() <= Date.now()) return null;
  return token;
}

/**
 * Atomically takes a token out of the database. Two concurrent requests
 * with the same link cannot both succeed.
 */
export async function consumeToken(raw: string, type: TokenType) {
  const token = await AuthToken.findOneAndDelete({
    tokenHash: hashToken(raw),
    type,
    expiresAt: { $gt: new Date() },
  });
  return token;
}
