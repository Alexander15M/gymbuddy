import { NextResponse } from "next/server";
import { createNeonDb } from "../../../../db/neon/client";
import { neonInboxRepository } from "../../../../db/neon/inbox";
import { constantTimeEqual } from "../../../../lib/auth/access";

function isCronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const auth = request.headers.get("authorization") ?? "";
  return constantTimeEqual(auth, `Bearer ${secret}`);
}

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!process.env.DATABASE_URL) {
    return NextResponse.json({ error: "db_unconfigured" }, { status: 500 });
  }

  const db = createNeonDb();
  const result = await neonInboxRepository(db).deleteExpired();
  return NextResponse.json({ ok: true, ...result });
}
