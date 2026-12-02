import { neon } from "@neondatabase/serverless";
import { NextResponse } from "next/server";

export async function GET() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    return NextResponse.json({ ok: true, db: "unconfigured" });
  }

  try {
    const sql = neon(databaseUrl);
    await sql`SELECT 1`;
    return NextResponse.json({ ok: true, db: "ok" });
  } catch {
    return NextResponse.json(
      { ok: false, db: "error" },
      { status: 503 },
    );
  }
}
