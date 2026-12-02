import { NextResponse } from "next/server";
import { z } from "zod";
import { createNeonDb } from "../../../../../db/neon/client";
import { neonUsersRepository } from "../../../../../db/neon/users";
import {
  getAuthenticatedAppUser,
  isValidInviteCode,
} from "../../../../../lib/auth/access";

const redeemSchema = z.object({
  inviteCode: z.string().trim().min(1).max(128),
});

export async function POST(request: Request) {
  const ctx = await getAuthenticatedAppUser();
  if (!ctx) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  if (ctx.appUser.accessStatus === "revoked") {
    return NextResponse.json({ error: "access_revoked" }, { status: 403 });
  }

  if (ctx.appUser.accessStatus === "approved") {
    return NextResponse.json({ approved: true, accessStatus: "approved" });
  }

  const body = await request.json().catch(() => null);
  const parsed = redeemSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_invite_code" },
      { status: 400 },
    );
  }

  if (!isValidInviteCode(parsed.data.inviteCode)) {
    return NextResponse.json(
      { error: "invalid_invite_code" },
      { status: 403 },
    );
  }

  const db = createNeonDb();
  const updated = await neonUsersRepository(db).setAccessStatus(
    ctx.user.id,
    "approved",
    parsed.data.inviteCode,
  );

  return NextResponse.json({
    approved: true,
    accessStatus: updated?.accessStatus ?? "approved",
  });
}
