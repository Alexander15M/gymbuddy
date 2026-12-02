import { createHash, timingSafeEqual } from "node:crypto";
import { createNeonDb } from "../../db/neon/client";
import { neonUsersRepository, type AppUserRecord } from "../../db/neon/users";
import { getNeonAuth, isNeonAuthConfigured } from "./server";

export interface AuthenticatedContext {
  user: {
    id: string;
    email: string | null;
    name: string | null;
  };
  appUser: AppUserRecord;
}

/** Constant-time SHA-256 string equality for secrets and invite codes. */
export function constantTimeEqual(a: string, b: string): boolean {
  const hashA = createHash("sha256").update(a).digest();
  const hashB = createHash("sha256").update(b).digest();
  return timingSafeEqual(hashA, hashB);
}

/** Check whether `code` matches any comma-separated code in `INVITE_CODES`. */
export function isValidInviteCode(
  code: string,
  rawInviteCodes = process.env.INVITE_CODES,
): boolean {
  const trimmed = code.trim();
  if (!trimmed || !rawInviteCodes) return false;

  const allowed = rawInviteCodes
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);

  return allowed.some((expected) => constantTimeEqual(trimmed, expected));
}

function shouldAutoApprove(userId: string, email: string | null): boolean {
  const adminId = process.env.ADMIN_USER_ID?.trim();
  if (adminId && userId === adminId) return true;
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (adminEmail && email?.toLowerCase() === adminEmail) return true;
  return false;
}

/** Read current Neon Auth session and ensure a synced `app_users` row exists. */
export async function getAuthenticatedAppUser(): Promise<AuthenticatedContext | null> {
  if (!isNeonAuthConfigured() || !process.env.DATABASE_URL) {
    return null;
  }

  const { data: session } = await getNeonAuth().getSession();
  const sessionUser = session?.user;
  if (!sessionUser?.id) return null;

  const email = sessionUser.email ?? null;
  const name = sessionUser.name ?? null;
  const db = createNeonDb();
  const appUser = await neonUsersRepository(db).ensureUser({
    userId: sessionUser.id,
    email,
    displayName: name,
    autoApprove: shouldAutoApprove(sessionUser.id, email),
  });

  return {
    user: { id: sessionUser.id, email, name },
    appUser,
  };
}

export function isAdminContext(ctx: AuthenticatedContext): boolean {
  return shouldAutoApprove(ctx.user.id, ctx.user.email);
}

/** Resolve an authenticated, approved user or return a 401/403 Response. */
export async function requireApprovedUser(): Promise<
  | { ok: true; ctx: AuthenticatedContext }
  | { ok: false; status: 401 | 403; error: string }
> {
  const ctx = await getAuthenticatedAppUser();
  if (!ctx) return { ok: false, status: 401, error: "unauthorized" };
  if (ctx.appUser.accessStatus !== "approved") {
    return { ok: false, status: 403, error: "approval_required" };
  }
  return { ok: true, ctx };
}
