import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { sql } from "drizzle-orm";
import { createNeonDb, type NeonDatabase } from "../src/db/neon/client";
import {
  appUsers,
  exercises,
  telegramSessions,
  workoutExercises,
  workouts,
  workoutSets,
} from "../src/db/neon/schema";
import { parseD1ExportSql, type ParsedD1Dump } from "./d1-export-parser";

export interface MigrationSummary {
  exercisesInserted: number;
  workoutsInserted: number;
  workoutExercisesInserted: number;
  workoutSetsInserted: number;
  telegramSessionsInserted: number;
}

/** Idempotently insert parsed D1 rows into Neon Postgres under `userId`. */
export async function migrateDumpToNeon(
  db: NeonDatabase,
  dump: ParsedD1Dump,
  userId: string,
): Promise<MigrationSummary> {
  await db
    .insert(appUsers)
    .values({
      userId,
      accessStatus: "approved",
    })
    .onConflictDoNothing();

  let exercisesInserted = 0;
  for (const row of dump.exercises) {
    const res = await db
      .insert(exercises)
      .values({
        id: row.id,
        canonicalName: row.canonicalName,
        muscleGroup: row.muscleGroup,
        equipment: row.equipment,
        createdAt: new Date(row.createdAt),
      })
      .onConflictDoNothing()
      .returning({ id: exercises.id });
    exercisesInserted += res.length;
  }

  // Remap exercise IDs if a canonical exercise already existed under another UUID.
  const allExercises = await db
    .select({ id: exercises.id, canonicalName: exercises.canonicalName })
    .from(exercises);
  const canonicalToId = new Map<string, string>();
  for (const ex of allExercises) {
    canonicalToId.set(ex.canonicalName.toLowerCase(), ex.id);
  }
  const d1ExerciseRemap = new Map<string, string>();
  for (const ex of dump.exercises) {
    const resolvedId = canonicalToId.get(ex.canonicalName.toLowerCase());
    if (resolvedId) d1ExerciseRemap.set(ex.id, resolvedId);
  }

  let workoutsInserted = 0;
  for (const row of dump.workouts) {
    const res = await db
      .insert(workouts)
      .values({
        id: row.id,
        userId,
        workoutDate: row.workoutDate,
        workoutType: row.workoutType,
        notes: row.notes,
        source: row.source,
        createdAt: new Date(row.createdAt),
        updatedAt: new Date(row.updatedAt),
      })
      .onConflictDoNothing()
      .returning({ id: workouts.id });
    workoutsInserted += res.length;
  }

  let workoutExercisesInserted = 0;
  for (const row of dump.workoutExercises) {
    const exerciseId = d1ExerciseRemap.get(row.exerciseId) ?? row.exerciseId;
    const res = await db
      .insert(workoutExercises)
      .values({
        id: row.id,
        workoutId: row.workoutId,
        exerciseId,
        position: row.position,
      })
      .onConflictDoNothing()
      .returning({ id: workoutExercises.id });
    workoutExercisesInserted += res.length;
  }

  let workoutSetsInserted = 0;
  for (const row of dump.workoutSets) {
    const res = await db
      .insert(workoutSets)
      .values({
        id: row.id,
        workoutExerciseId: row.workoutExerciseId,
        setNumber: row.setNumber,
        reps: row.reps,
        weight: row.weight,
        weightUnit: row.weightUnit,
        notes: row.notes,
      })
      .onConflictDoNothing()
      .returning({ id: workoutSets.id });
    workoutSetsInserted += res.length;
  }

  let telegramSessionsInserted = 0;
  for (const row of dump.telegramSessions) {
    const res = await db
      .insert(telegramSessions)
      .values({
        chatId: row.chatId,
        userId,
        lastWorkoutId: row.lastWorkoutId,
        pendingClarificationText: row.pendingClarificationText,
        pendingClarificationDate: row.pendingClarificationDate,
        pendingTargetWorkoutId: row.pendingTargetWorkoutId,
        updatedAt: new Date(row.updatedAt),
      })
      .onConflictDoUpdate({
        target: telegramSessions.chatId,
        set: {
          userId,
          lastWorkoutId: sql`EXCLUDED.last_workout_id`,
          updatedAt: sql`EXCLUDED.updated_at`,
        },
      })
      .returning({ chatId: telegramSessions.chatId });
    telegramSessionsInserted += res.length;
  }

  return {
    exercisesInserted,
    workoutsInserted,
    workoutExercisesInserted,
    workoutSetsInserted,
    telegramSessionsInserted,
  };
}

async function main() {
  const inputPath = resolve(
    process.argv[2] ?? "scratch/d1-export.sql",
  );
  const userId = process.env.MIGRATION_USER_ID?.trim();
  if (!userId) {
    throw new Error(
      "MIGRATION_USER_ID env var is required (target Neon Auth user_id)",
    );
  }

  const sqlText = await readFile(inputPath, "utf8");
  const dump = parseD1ExportSql(sqlText);
  const db = createNeonDb(process.env.DATABASE_URL);
  const summary = await migrateDumpToNeon(db, dump, userId);

  console.log("D1 -> Neon migration complete:", summary);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch((err) => {
    console.error("D1 -> Neon migration failed:", err);
    process.exitCode = 1;
  });
}
