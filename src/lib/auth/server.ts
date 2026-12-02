import { createNeonAuth, type NeonAuth } from "@neondatabase/auth/next/server";

let cachedAuth: NeonAuth | null = null;

export function isNeonAuthConfigured(): boolean {
  return Boolean(
    process.env.NEON_AUTH_BASE_URL?.trim() &&
      (process.env.NEON_AUTH_COOKIE_SECRET?.length ?? 0) >= 32,
  );
}

/** Lazily initialize Neon Auth so `next build` succeeds even before env vars are set. */
export function getNeonAuth(): NeonAuth {
  if (cachedAuth) return cachedAuth;

  const baseUrl = process.env.NEON_AUTH_BASE_URL?.trim();
  const secret = process.env.NEON_AUTH_COOKIE_SECRET;
  if (!baseUrl || !secret || secret.length < 32) {
    throw new Error(
      "NEON_AUTH_BASE_URL and NEON_AUTH_COOKIE_SECRET (>= 32 chars) must be configured",
    );
  }

  cachedAuth = createNeonAuth({
    baseUrl,
    cookies: { secret },
  });
  return cachedAuth;
}
