import { randomBytes, randomInt } from "node:crypto";
import { NextResponse } from "next/server";
import { createNeonDb } from "../../../../../db/neon/client";
import { neonUsersRepository } from "../../../../../db/neon/users";
import { getAuthenticatedAppUser } from "../../../../../lib/auth/access";

const LINK_TTL_MS = 15 * 60_000;

export async function POST() {
  const ctx = await getAuthenticatedAppUser();
  if (!ctx) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (ctx.appUser.accessStatus !== "approved") {
    return NextResponse.json({ error: "approval_required" }, { status: 403 });
  }

  const token = randomBytes(16).toString("hex");
  const code = String(randomInt(100_000, 1_000_000));
  const expiresAt = new Date(Date.now() + LINK_TTL_MS);

  const db = createNeonDb();
  await neonUsersRepository(db).createTelegramLinkToken({
    userId: ctx.user.id,
    token,
    code,
    expiresAt,
  });

  const botUsername = process.env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "");
  const deepLink = botUsername
    ? `https://t.me/${botUsername}?start=${token}`
    : null;

  return NextResponse.json({
    deepLink,
    token,
    code,
    expiresAt: expiresAt.toISOString(),
  });
}
