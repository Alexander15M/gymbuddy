import { NextResponse } from "next/server";
import { createNeonDb } from "../../../../../db/neon/client";
import { neonWorkoutsRepository } from "../../../../../db/neon/workouts";
import { computeTonnageSummary } from "../../../../../domain/tonnage";
import type { WeightUnit, Workout } from "../../../../../domain/workout";
import { requireApprovedUser } from "../../../../../lib/auth/access";
import { localIsoDate } from "../../../../../telegram/weeklySummaryFormat";

export async function GET(request: Request) {
  const auth = await requireApprovedUser();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const url = new URL(request.url);
  const unitParam = url.searchParams.get("unit");
  const unit: WeightUnit =
    unitParam === "kg" || unitParam === "lb"
      ? unitParam
      : auth.ctx.appUser.preferredUnit;

  const db = createNeonDb();
  const repo = neonWorkoutsRepository(db);
  const allWorkouts: Workout[] = [];
  let offset = 0;
  const pageSize = 100;

  while (true) {
    const page = await repo.list(auth.ctx.user.id, {
      limit: pageSize,
      offset,
    });
    allWorkouts.push(...page.items);
    if (allWorkouts.length >= page.total || page.items.length < pageSize) {
      break;
    }
    offset += pageSize;
  }

  const referenceDate = localIsoDate(
    new Date(),
    auth.ctx.appUser.timezoneOffsetMinutes / 60,
  );
  return NextResponse.json(
    computeTonnageSummary(allWorkouts, unit, referenceDate),
  );
}
