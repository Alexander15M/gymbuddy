import { NextResponse } from "next/server";
import { createNeonDb } from "../../../../../db/neon/client";
import { neonHealthRepository } from "../../../../../db/neon/health";
import { neonWorkoutsRepository } from "../../../../../db/neon/workouts";
import { computeExerciseProjections } from "../../../../../domain/projections";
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
  const workoutsRepo = neonWorkoutsRepository(db);
  const healthRepo = neonHealthRepository(db);

  const allWorkouts: Workout[] = [];
  let offset = 0;
  const pageSize = 100;
  while (true) {
    const page = await workoutsRepo.list(auth.ctx.user.id, {
      limit: pageSize,
      offset,
    });
    allWorkouts.push(...page.items);
    if (allWorkouts.length >= page.total || page.items.length < pageSize) {
      break;
    }
    offset += pageSize;
  }

  const healthSnapshot = await healthRepo.getRecentSnapshot(auth.ctx.user.id);
  const latestWithWeight = healthSnapshot.dailyMetrics.find(
    (m) => m.bodyWeightKg !== null,
  );
  const bodyWeightKg = latestWithWeight?.bodyWeightKg ?? null;

  const referenceDate = localIsoDate(
    new Date(),
    auth.ctx.appUser.timezoneOffsetMinutes / 60,
  );

  const projections = computeExerciseProjections(
    allWorkouts,
    unit,
    referenceDate,
    bodyWeightKg,
  );

  return NextResponse.json({
    unit,
    bodyWeightKg,
    projections,
  });
}
