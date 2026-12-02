import { NextResponse } from "next/server";
import { z } from "zod";
import { createNeonDb } from "../../../../../db/neon/client";
import { neonHealthRepository } from "../../../../../db/neon/health";
import { requireApprovedUser } from "../../../../../lib/auth/access";

const createTokenSchema = z.object({
  label: z.string().trim().min(1).max(80).default("Apple / Google Health"),
});

export async function GET() {
  const auth = await requireApprovedUser();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const db = createNeonDb();
  const tokens = await neonHealthRepository(db).listSyncTokens(
    auth.ctx.user.id,
  );
  return NextResponse.json({ items: tokens });
}

export async function POST(request: Request) {
  const auth = await requireApprovedUser();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const body = await request.json().catch(() => ({}));
  const parsed = createTokenSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const db = createNeonDb();
  const created = await neonHealthRepository(db).createSyncToken(
    auth.ctx.user.id,
    parsed.data.label,
  );
  return NextResponse.json(created, { status: 201 });
}

export async function DELETE(request: Request) {
  const auth = await requireApprovedUser();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const url = new URL(request.url);
  const id = url.searchParams.get("id")?.trim();
  if (!id) {
    return NextResponse.json({ error: "missing_id" }, { status: 400 });
  }

  const db = createNeonDb();
  const revoked = await neonHealthRepository(db).revokeSyncToken(
    auth.ctx.user.id,
    id,
  );
  if (!revoked) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return NextResponse.json({ id, revoked: true });
}
