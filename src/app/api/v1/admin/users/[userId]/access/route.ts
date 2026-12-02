import { NextResponse } from "next/server";
import { z } from "zod";
import { createNeonDb } from "../../../../../../../db/neon/client";
import { neonUsersRepository } from "../../../../../../../db/neon/users";
import {
  constantTimeEqual,
  getAuthenticatedAppUser,
  isAdminContext,
} from "../../../../../../../lib/auth/access";

const bodySchema = z.object({
  accessStatus: z.enum(["approved", "pending", "revoked"]),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ userId: string }> },
) {
  const adminKey = process.env.ADMIN_API_KEY?.trim();
  const headerKey = request.headers.get("x-admin-key")?.trim();
  const keyAuthorized = Boolean(
    adminKey && headerKey && constantTimeEqual(headerKey, adminKey),
  );

  if (!keyAuthorized) {
    const ctx = await getAuthenticatedAppUser();
    if (!ctx || !isAdminContext(ctx)) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
  }

  const body = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const { userId } = await context.params;
  const db = createNeonDb();
  const updated = await neonUsersRepository(db).setAccessStatus(
    userId,
    parsed.data.accessStatus,
  );
  if (!updated) {
    return NextResponse.json({ error: "user_not_found" }, { status: 404 });
  }

  return NextResponse.json({
    userId: updated.userId,
    accessStatus: updated.accessStatus,
  });
}
