import { and, asc, desc, eq, gte, ilike, isNotNull, lte, sql } from "drizzle-orm";
import type {
  AnalyticsQueryResult,
  HeaviestLiftRecord,
  LastExerciseSession,
  MuscleGroupSets,
  WeeklyReport,
  WeeklySetsByExercise,
  WeeklySetsSummary,
  WorkoutQuery,
} from "../../domain/analytics";
import type { WeightUnit } from "../../domain/workout";
import type { NeonDatabase } from "./client";
import {
  exercises,
  workoutExercises,
  workouts,
  workoutSets,
} from "./schema";
import { neonWorkoutsRepository } from "./workouts";

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function toWeightUnit(value: string | null): WeightUnit | null {
  return value === "kg" || value === "lb" ? value : null;
}

/** Computes the ISO week range (Monday..Sunday) containing `isoDate` (YYYY-MM-DD). */
export function isoWeekRange(isoDate: string): {
  fromDate: string;
  toDate: string;
} {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  const day = date.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(date.getTime() + diffToMonday * 86_400_000);
  const sunday = new Date(monday.getTime() + 6 * 86_400_000);
  return {
    fromDate: monday.toISOString().slice(0, 10),
    toDate: sunday.toISOString().slice(0, 10),
  };
}

export function neonAnalyticsRepository(db: NeonDatabase) {
  const workoutsRepo = neonWorkoutsRepository(db);

  async function lastExerciseSession(
    userId: string,
    exerciseName: string,
  ): Promise<LastExerciseSession | null> {
    const pattern = `%${escapeLike(exerciseName.trim())}%`;
    const [match] = await db
      .select({
        workoutId: workouts.id,
        workoutDate: workouts.workoutDate,
        workoutType: workouts.workoutType,
        workoutExerciseId: workoutExercises.id,
        canonicalName: exercises.canonicalName,
      })
      .from(workoutExercises)
      .innerJoin(workouts, eq(workouts.id, workoutExercises.workoutId))
      .innerJoin(exercises, eq(exercises.id, workoutExercises.exerciseId))
      .where(
        and(
          eq(workouts.userId, userId),
          ilike(exercises.canonicalName, pattern),
        ),
      )
      .orderBy(desc(workouts.workoutDate), desc(workouts.createdAt))
      .limit(1);

    if (!match) return null;

    const setRows = await db
      .select()
      .from(workoutSets)
      .where(eq(workoutSets.workoutExerciseId, match.workoutExerciseId))
      .orderBy(asc(workoutSets.setNumber));

    return {
      workoutId: match.workoutId,
      workoutDate: match.workoutDate,
      workoutType: match.workoutType,
      canonicalName: match.canonicalName,
      sets: setRows.map((s) => ({
        id: s.id,
        setNumber: s.setNumber,
        reps: s.reps,
        weight: s.weight,
        weightUnit: toWeightUnit(s.weightUnit),
        notes: s.notes,
      })),
    };
  }

  async function heaviestLift(
    userId: string,
    exerciseName: string | null,
    limit = 3,
  ): Promise<HeaviestLiftRecord[]> {
    const conditions = [
      eq(workouts.userId, userId),
      isNotNull(workoutSets.weight),
    ];
    if (exerciseName?.trim()) {
      conditions.push(
        ilike(exercises.canonicalName, `%${escapeLike(exerciseName.trim())}%`),
      );
    }

    const rows = await db
      .select({
        workoutId: workouts.id,
        workoutDate: workouts.workoutDate,
        canonicalName: exercises.canonicalName,
        weight: workoutSets.weight,
        weightUnit: workoutSets.weightUnit,
        reps: workoutSets.reps,
        notes: workoutSets.notes,
      })
      .from(workoutSets)
      .innerJoin(
        workoutExercises,
        eq(workoutExercises.id, workoutSets.workoutExerciseId),
      )
      .innerJoin(workouts, eq(workouts.id, workoutExercises.workoutId))
      .innerJoin(exercises, eq(exercises.id, workoutExercises.exerciseId))
      .where(and(...conditions))
      .orderBy(
        desc(workoutSets.weight),
        desc(sql`coalesce(${workoutSets.reps}, 0)`),
        desc(workouts.workoutDate),
      )
      .limit(limit);

    return rows.map((row) => ({
      workoutId: row.workoutId,
      workoutDate: row.workoutDate,
      canonicalName: row.canonicalName,
      weight: row.weight ?? 0,
      weightUnit: toWeightUnit(row.weightUnit),
      reps: row.reps,
      notes: row.notes,
    }));
  }

  async function weeklySets(
    userId: string,
    options: {
      fromDate: string;
      toDate: string;
      exerciseName?: string | null;
    },
  ): Promise<WeeklySetsSummary> {
    const baseConditions = [
      eq(workouts.userId, userId),
      gte(workouts.workoutDate, options.fromDate),
      lte(workouts.workoutDate, options.toDate),
    ];
    if (options.exerciseName?.trim()) {
      baseConditions.push(
        ilike(
          exercises.canonicalName,
          `%${escapeLike(options.exerciseName.trim())}%`,
        ),
      );
    }

    const [byExerciseRows, workoutCountRows] = await Promise.all([
      db
        .select({
          canonicalName: exercises.canonicalName,
          muscleGroup: exercises.muscleGroup,
          sets: sql<number>`count(${workoutSets.id})::int`,
          totalReps: sql<number>`coalesce(sum(coalesce(${workoutSets.reps}, 0)), 0)::int`,
        })
        .from(workoutSets)
        .innerJoin(
          workoutExercises,
          eq(workoutExercises.id, workoutSets.workoutExerciseId),
        )
        .innerJoin(workouts, eq(workouts.id, workoutExercises.workoutId))
        .innerJoin(exercises, eq(exercises.id, workoutExercises.exerciseId))
        .where(and(...baseConditions))
        .groupBy(exercises.id, exercises.canonicalName, exercises.muscleGroup)
        .orderBy(
          desc(sql`count(${workoutSets.id})`),
          asc(sql`lower(${exercises.canonicalName})`),
        ),
      db
        .select({
          workoutCount: sql<number>`count(distinct ${workouts.id})::int`,
        })
        .from(workouts)
        .leftJoin(
          workoutExercises,
          eq(workoutExercises.workoutId, workouts.id),
        )
        .leftJoin(exercises, eq(exercises.id, workoutExercises.exerciseId))
        .where(and(...baseConditions)),
    ]);

    const byExercise: WeeklySetsByExercise[] = byExerciseRows.map((row) => ({
      canonicalName: row.canonicalName,
      muscleGroup: row.muscleGroup,
      sets: row.sets,
      totalReps: row.totalReps,
    }));

    const totalSets = byExercise.reduce((sum, row) => sum + row.sets, 0);
    const workoutCount = workoutCountRows[0]?.workoutCount ?? 0;

    const muscleTotals = new Map<string, number>();
    for (const row of byExercise) {
      const group = row.muscleGroup?.trim().toLowerCase() || "unspecified";
      muscleTotals.set(group, (muscleTotals.get(group) ?? 0) + row.sets);
    }
    const byMuscleGroup: MuscleGroupSets[] = [...muscleTotals.entries()]
      .map(([muscleGroup, sets]) => ({ muscleGroup, sets }))
      .sort(
        (a, b) => b.sets - a.sets || a.muscleGroup.localeCompare(b.muscleGroup),
      );

    return {
      fromDate: options.fromDate,
      toDate: options.toDate,
      workoutCount,
      totalSets,
      byExercise,
      byMuscleGroup,
    };
  }

  async function weeklyReport(
    userId: string,
    referenceDate: string,
  ): Promise<WeeklyReport> {
    const currentRange = isoWeekRange(referenceDate);
    const prevRefDate = new Date(
      new Date(`${currentRange.fromDate}T00:00:00.000Z`).getTime() - 86_400_000,
    )
      .toISOString()
      .slice(0, 10);
    const prevRange = isoWeekRange(prevRefDate);

    const [currentWeek, prevFull] = await Promise.all([
      weeklySets(userId, {
        fromDate: currentRange.fromDate,
        toDate: currentRange.toDate,
      }),
      weeklySets(userId, {
        fromDate: prevRange.fromDate,
        toDate: prevRange.toDate,
      }),
    ]);

    return {
      currentWeek,
      previousWeek: {
        fromDate: prevFull.fromDate,
        toDate: prevFull.toDate,
        workoutCount: prevFull.workoutCount,
        totalSets: prevFull.totalSets,
        byMuscleGroup: prevFull.byMuscleGroup,
      },
    };
  }

  return {
    lastExerciseSession,
    heaviestLift,
    weeklySets,
    weeklyReport,

    async runQuery(
      userId: string,
      query: WorkoutQuery,
      referenceDate: string,
    ): Promise<AnalyticsQueryResult> {
      switch (query.type) {
        case "workouts_by_date": {
          const fromDate = query.fromDate ?? referenceDate;
          const toDate = query.toDate ?? fromDate;
          const page = await workoutsRepo.list(userId, {
            from: fromDate,
            to: toDate,
            ...(query.workoutType ? { type: query.workoutType } : {}),
            limit: 20,
            offset: 0,
          });
          return {
            type: "workouts_by_date",
            fromDate,
            toDate,
            workouts: page.items,
          };
        }

        case "last_session": {
          if (query.exerciseName) {
            return {
              type: "last_session",
              workout: null,
              exerciseSession: await lastExerciseSession(
                userId,
                query.exerciseName,
              ),
            };
          }
          const page = await workoutsRepo.list(userId, {
            ...(query.workoutType ? { type: query.workoutType } : {}),
            limit: 1,
            offset: 0,
          });
          return {
            type: "last_session",
            workout: page.items[0] ?? null,
            exerciseSession: null,
          };
        }

        case "heaviest_lift":
          return {
            type: "heaviest_lift",
            exerciseName: query.exerciseName,
            records: await heaviestLift(userId, query.exerciseName),
          };

        case "weekly_sets": {
          const week = isoWeekRange(referenceDate);
          const fromDate = query.fromDate ?? week.fromDate;
          const toDate = query.toDate ?? week.toDate;
          return {
            type: "weekly_sets",
            summary: await weeklySets(userId, {
              fromDate,
              toDate,
              exerciseName: query.exerciseName,
            }),
          };
        }
      }
    },
  };
}
