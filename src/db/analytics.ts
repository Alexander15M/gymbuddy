import type {
  AnalyticsQueryResult,
  HeaviestLiftRecord,
  LastExerciseSession,
  MuscleGroupSets,
  WeeklyReport,
  WeeklySetsByExercise,
  WeeklySetsSummary,
  WorkoutQuery,
} from "../domain/analytics";
import type { WeightUnit } from "../domain/workout";
import { workoutsRepository } from "./workouts";

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/** Computes the ISO week range (Monday..Sunday) containing `isoDate` (YYYY-MM-DD). */
export function isoWeekRange(isoDate: string): {
  fromDate: string;
  toDate: string;
} {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  const day = date.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(date.getTime() + diffToMonday * 86_400_000);
  const sunday = new Date(monday.getTime() + 6 * 86_400_000);
  return {
    fromDate: monday.toISOString().slice(0, 10),
    toDate: sunday.toISOString().slice(0, 10),
  };
}

interface HeaviestLiftRow {
  workout_id: string;
  workout_date: string;
  canonical_name: string;
  weight: number;
  weight_unit: WeightUnit | null;
  reps: number | null;
  notes: string | null;
}

interface WeeklySetRow {
  canonical_name: string;
  muscle_group: string | null;
  sets: number;
  total_reps: number;
}

export function analyticsRepository(db: D1Database) {
  const workouts = workoutsRepository(db);

  async function lastExerciseSession(
    exerciseName: string,
  ): Promise<LastExerciseSession | null> {
    const pattern = `%${escapeLike(exerciseName.trim())}%`;
    const match = await db
      .prepare(
        `SELECT w.id AS workout_id, w.workout_date, w.workout_type,
                we.id AS workout_exercise_id, e.canonical_name
         FROM workout_exercises we
         JOIN workouts w ON w.id = we.workout_id
         JOIN exercises e ON e.id = we.exercise_id
         WHERE e.canonical_name LIKE ? ESCAPE '\\'
         ORDER BY w.workout_date DESC, w.created_at DESC
         LIMIT 1`,
      )
      .bind(pattern)
      .first<{
        workout_id: string;
        workout_date: string;
        workout_type: string;
        workout_exercise_id: string;
        canonical_name: string;
      }>();

    if (!match) return null;

    const setsResult = await db
      .prepare(
        `SELECT id, set_number, reps, weight, weight_unit, notes
         FROM workout_sets
         WHERE workout_exercise_id = ?
         ORDER BY set_number`,
      )
      .bind(match.workout_exercise_id)
      .all<{
        id: string;
        set_number: number;
        reps: number | null;
        weight: number | null;
        weight_unit: WeightUnit | null;
        notes: string | null;
      }>();

    return {
      workoutId: match.workout_id,
      workoutDate: match.workout_date,
      workoutType: match.workout_type,
      canonicalName: match.canonical_name,
      sets: setsResult.results.map((row) => ({
        id: row.id,
        setNumber: row.set_number,
        reps: row.reps,
        weight: row.weight,
        weightUnit: row.weight_unit,
        notes: row.notes,
      })),
    };
  }

  async function heaviestLift(
    exerciseName: string | null,
    limit = 3,
  ): Promise<HeaviestLiftRecord[]> {
    const hasFilter = Boolean(exerciseName?.trim());
    const where = hasFilter
      ? "WHERE ws.weight IS NOT NULL AND e.canonical_name LIKE ? ESCAPE '\\'"
      : "WHERE ws.weight IS NOT NULL";
    const params: (string | number)[] = hasFilter
      ? [`%${escapeLike(exerciseName!.trim())}%`, limit]
      : [limit];

    const result = await db
      .prepare(
        `SELECT w.id AS workout_id, w.workout_date, e.canonical_name,
                ws.weight, ws.weight_unit, ws.reps, ws.notes
         FROM workout_sets ws
         JOIN workout_exercises we ON we.id = ws.workout_exercise_id
         JOIN workouts w ON w.id = we.workout_id
         JOIN exercises e ON e.id = we.exercise_id
         ${where}
         ORDER BY ws.weight DESC, COALESCE(ws.reps, 0) DESC, w.workout_date DESC
         LIMIT ?`,
      )
      .bind(...params)
      .all<HeaviestLiftRow>();

    return result.results.map((row) => ({
      workoutId: row.workout_id,
      workoutDate: row.workout_date,
      canonicalName: row.canonical_name,
      weight: row.weight,
      weightUnit: row.weight_unit,
      reps: row.reps,
      notes: row.notes,
    }));
  }

  async function weeklySets(options: {
    fromDate: string;
    toDate: string;
    exerciseName?: string | null;
  }): Promise<WeeklySetsSummary> {
    const filters = ["w.workout_date >= ?", "w.workout_date <= ?"];
    const params: string[] = [options.fromDate, options.toDate];

    if (options.exerciseName?.trim()) {
      filters.push("e.canonical_name LIKE ? ESCAPE '\\'");
      params.push(`%${escapeLike(options.exerciseName.trim())}%`);
    }
    const where = `WHERE ${filters.join(" AND ")}`;

    const [byExerciseResult, workoutCountResult] = (await db.batch([
      db
        .prepare(
          `SELECT e.canonical_name, e.muscle_group,
                  COUNT(ws.id) AS sets,
                  COALESCE(SUM(COALESCE(ws.reps, 0)), 0) AS total_reps
           FROM workout_sets ws
           JOIN workout_exercises we ON we.id = ws.workout_exercise_id
           JOIN workouts w ON w.id = we.workout_id
           JOIN exercises e ON e.id = we.exercise_id
           ${where}
           GROUP BY e.id, e.canonical_name, e.muscle_group
           ORDER BY sets DESC, e.canonical_name COLLATE NOCASE`,
        )
        .bind(...params),
      db
        .prepare(
          `SELECT COUNT(DISTINCT w.id) AS workout_count
           FROM workouts w
           LEFT JOIN workout_exercises we ON we.workout_id = w.id
           LEFT JOIN exercises e ON e.id = we.exercise_id
           ${where}`,
        )
        .bind(...params),
    ])) as [D1Result<WeeklySetRow>, D1Result<{ workout_count: number }>];

    const byExercise: WeeklySetsByExercise[] = byExerciseResult.results.map(
      (row) => ({
        canonicalName: row.canonical_name,
        muscleGroup: row.muscle_group,
        sets: row.sets,
        totalReps: row.total_reps,
      }),
    );

    const totalSets = byExercise.reduce((sum, row) => sum + row.sets, 0);
    const workoutCount = workoutCountResult.results[0]?.workout_count ?? 0;

    const muscleTotals = new Map<string, number>();
    for (const row of byExercise) {
      const group = row.muscleGroup?.trim().toLowerCase() || "unspecified";
      muscleTotals.set(group, (muscleTotals.get(group) ?? 0) + row.sets);
    }
    const byMuscleGroup: MuscleGroupSets[] = [...muscleTotals.entries()]
      .map(([muscleGroup, sets]) => ({ muscleGroup, sets }))
      .sort((a, b) => b.sets - a.sets || a.muscleGroup.localeCompare(b.muscleGroup));

    return {
      fromDate: options.fromDate,
      toDate: options.toDate,
      workoutCount,
      totalSets,
      byExercise,
      byMuscleGroup,
    };
  }

  async function weeklyReport(referenceDate: string): Promise<WeeklyReport> {
    const currentRange = isoWeekRange(referenceDate);
    const prevRefDate = new Date(
      new Date(`${currentRange.fromDate}T00:00:00.000Z`).getTime() - 86_400_000,
    )
      .toISOString()
      .slice(0, 10);
    const prevRange = isoWeekRange(prevRefDate);

    const [currentWeek, prevFull] = await Promise.all([
      weeklySets({
        fromDate: currentRange.fromDate,
        toDate: currentRange.toDate,
      }),
      weeklySets({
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
      query: WorkoutQuery,
      referenceDate: string,
    ): Promise<AnalyticsQueryResult> {
      switch (query.type) {
        case "workouts_by_date": {
          const fromDate = query.fromDate ?? referenceDate;
          const toDate = query.toDate ?? fromDate;
          const page = await workouts.list({
            limit: 20,
            offset: 0,
            workoutDateFrom: fromDate,
            workoutDateTo: toDate,
            ...(query.workoutType ? { workoutType: query.workoutType } : {}),
          });
          return {
            type: "workouts_by_date",
            fromDate,
            toDate,
            workouts: page.items,
          };
        }

        case "last_session": {
          if (query.exerciseName?.trim()) {
            const exerciseSession = await lastExerciseSession(
              query.exerciseName,
            );
            return {
              type: "last_session",
              workout: null,
              exerciseSession,
            };
          }
          const page = await workouts.list({
            limit: 1,
            offset: 0,
            ...(query.workoutType ? { workoutType: query.workoutType } : {}),
          });
          return {
            type: "last_session",
            workout: page.items[0] ?? null,
            exerciseSession: null,
          };
        }

        case "heaviest_lift": {
          const records = await heaviestLift(query.exerciseName);
          return {
            type: "heaviest_lift",
            exerciseName: query.exerciseName,
            records,
          };
        }

        case "weekly_sets": {
          const range =
            query.fromDate && query.toDate
              ? { fromDate: query.fromDate, toDate: query.toDate }
              : isoWeekRange(referenceDate);
          const summary = await weeklySets({
            fromDate: range.fromDate,
            toDate: range.toDate,
            exerciseName: query.exerciseName,
          });
          return {
            type: "weekly_sets",
            summary,
          };
        }
      }
    },
  };
}
