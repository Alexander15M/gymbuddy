import { NextResponse } from "next/server";
import { createNeonDb } from "../../../../db/neon/client";
import { neonWorkoutsRepository } from "../../../../db/neon/workouts";
import { listWorkoutsQuerySchema } from "../../../../http/schemas";
import { requireApprovedUser } from "../../../../lib/auth/access";

export async function GET(request: Request) {
  const auth = await requireApprovedUser();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const url = new URL(request.url);
  const parsed = listWorkoutsQuerySchema.safeParse({
    limit: url.searchParams.get("limit") ?? undefined,
    offset: url.searchParams.get("offset") ?? undefined,
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
    type: url.searchParams.get("type") ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_query" }, { status: 400 });
  }

  const db = createNeonDb();
  const page = await neonWorkoutsRepository(db).list(auth.ctx.user.id, {
    ...(parsed.data.limit !== undefined ? { limit: parsed.data.limit } : {}),
    ...(parsed.data.offset !== undefined
      ? { offset: parsed.data.offset }
      : {}),
    ...(parsed.data.from !== undefined ? { from: parsed.data.from } : {}),
    ...(parsed.data.to !== undefined ? { to: parsed.data.to } : {}),
    ...(parsed.data.type !== undefined ? { type: parsed.data.type } : {}),
  });

  return NextResponse.json(page);
}
