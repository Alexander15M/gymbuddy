import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import type { Page } from "../../domain/page";
import type {
  CreateWorkoutInput,
  WeightUnit,
  Workout,
  WorkoutExercise,
  WorkoutExerciseInput,
  WorkoutSource,
} from "../../domain/workout";
import type { NeonDatabase } from "./client";
import {
  exercises,
  workoutExercises,
  workouts,
  workoutSets,
} from "./schema";

export interface ListNeonWorkoutsFilters {
  from?: string;
  to?: string;
  type?: string;
  limit?: number;
  offset?: number;
}

function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

function toWorkoutSource(value: string): WorkoutSource {
  return value === "telegram" ? "telegram" : "api";
}

function toWeightUnit(value: string | null): WeightUnit | null {
  return value === "kg" || value === "lb" ? value : null;
}

export function neonWorkoutsRepository(db: NeonDatabase) {
  async function resolveExerciseIds(
    inputs: WorkoutExerciseInput[],
  ): Promise<Map<string, string>> {
    const uniqueByLower = new Map<string, WorkoutExerciseInput>();
    for (const item of inputs) {
      const clean = normalizeName(item.name);
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (!uniqueByLower.has(key)) {
        uniqueByLower.set(key, { ...item, name: clean });
      }
    }

    for (const item of uniqueByLower.values()) {
      await db
        .insert(exercises)
        .values({
          id: crypto.randomUUID(),
          canonicalName: item.name,
          muscleGroup: item.muscleGroup ?? null,
          equipment: item.equipment ?? null,
        })
        .onConflictDoNothing();
    }

    const keys = [...uniqueByLower.keys()];
    if (keys.length === 0) return new Map();

    const rows = await db
      .select({ id: exercises.id, canonicalName: exercises.canonicalName })
      .from(exercises)
      .where(
        inArray(
          sql`lower(${exercises.canonicalName})`,
          keys,
        ),
      );

    const map = new Map<string, string>();
    for (const row of rows) {
      map.set(row.canonicalName.toLowerCase(), row.id);
    }
    return map;
  }

  async function hydrateExercises(
    workoutIds: string[],
  ): Promise<Map<string, WorkoutExercise[]>> {
    const result = new Map<string, WorkoutExercise[]>();
    if (workoutIds.length === 0) return result;

    const weRows = await db
      .select({
        id: workoutExercises.id,
        workoutId: workoutExercises.workoutId,
        exerciseId: workoutExercises.exerciseId,
        position: workoutExercises.position,
        canonicalName: exercises.canonicalName,
        muscleGroup: exercises.muscleGroup,
        equipment: exercises.equipment,
      })
      .from(workoutExercises)
      .innerJoin(exercises, eq(exercises.id, workoutExercises.exerciseId))
      .where(inArray(workoutExercises.workoutId, workoutIds))
      .orderBy(asc(workoutExercises.position));

    const weIds = weRows.map((r) => r.id);
    const setsByWe = new Map<
      string,
      Array<{
        id: string;
        setNumber: number;
        reps: number | null;
        weight: number | null;
        weightUnit: WeightUnit | null;
        rpe?: number | null;
        notes: string | null;
      }>
    >();

    if (weIds.length > 0) {
      const setRows = await db
        .select()
        .from(workoutSets)
        .where(inArray(workoutSets.workoutExerciseId, weIds))
        .orderBy(asc(workoutSets.setNumber));

      for (const s of setRows) {
        const list = setsByWe.get(s.workoutExerciseId) ?? [];
        list.push({
          id: s.id,
          setNumber: s.setNumber,
          reps: s.reps,
          weight: s.weight,
          weightUnit: toWeightUnit(s.weightUnit),
          rpe: s.rpe,
          notes: s.notes,
        });
        setsByWe.set(s.workoutExerciseId, list);
      }
    }

    for (const we of weRows) {
      const list = result.get(we.workoutId) ?? [];
      list.push({
        id: we.id,
        exerciseId: we.exerciseId,
        canonicalName: we.canonicalName,
        muscleGroup: we.muscleGroup,
        equipment: we.equipment,
        position: we.position,
        sets: setsByWe.get(we.id) ?? [],
      });
      result.set(we.workoutId, list);
    }

    return result;
  }

  async function insertWorkoutChildren(
    workoutId: string,
    exerciseInputs: WorkoutExerciseInput[],
    startPosition: number,
  ): Promise<void> {
    if (exerciseInputs.length === 0) return;
    const exerciseMap = await resolveExerciseIds(exerciseInputs);

    const weValues: Array<typeof workoutExercises.$inferInsert> = [];
    const setValues: Array<typeof workoutSets.$inferInsert> = [];

    exerciseInputs.forEach((exInput, idx) => {
      const cleanName = normalizeName(exInput.name);
      const exerciseId = exerciseMap.get(cleanName.toLowerCase());
      if (!exerciseId) {
        throw new Error(`Failed to resolve exercise ID for ${cleanName}`);
      }
      const weId = crypto.randomUUID();
      weValues.push({
        id: weId,
        workoutId,
        exerciseId,
        position: startPosition + idx,
      });

      exInput.sets.forEach((s, setIdx) => {
        setValues.push({
          id: crypto.randomUUID(),
          workoutExerciseId: weId,
          setNumber: setIdx + 1,
          reps: s.reps ?? null,
          weight: s.weight ?? null,
          weightUnit: s.weightUnit ?? null,
          rpe: s.rpe ?? null,
          notes: s.notes ?? null,
        });
      });
    });

    if (weValues.length > 0) {
      await db.insert(workoutExercises).values(weValues);
    }
    if (setValues.length > 0) {
      await db.insert(workoutSets).values(setValues);
    }
  }

  async function getById(userId: string, id: string): Promise<Workout | null> {
    const [row] = await db
      .select()
      .from(workouts)
      .where(and(eq(workouts.id, id), eq(workouts.userId, userId)))
      .limit(1);
    if (!row) return null;

    const exMap = await hydrateExercises([row.id]);
    return {
      id: row.id,
      workoutDate: row.workoutDate,
      workoutType: row.workoutType,
      notes: row.notes,
      source: toWorkoutSource(row.source),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      exercises: exMap.get(row.id) ?? [],
    };
  }

  return {
    getById,

    async create(userId: string, input: CreateWorkoutInput): Promise<Workout> {
      const id = crypto.randomUUID();
      const now = new Date();
      await db.insert(workouts).values({
        id,
        userId,
        workoutDate: input.workoutDate,
        workoutType: input.workoutType,
        notes: input.notes ?? null,
        source: input.source ?? "api",
        createdAt: now,
        updatedAt: now,
      });

      await insertWorkoutChildren(id, input.exercises, 0);
      const created = await getById(userId, id);
      if (!created) throw new Error("Failed to read back created workout");
      return created;
    },

    async list(
      userId: string,
      filters: ListNeonWorkoutsFilters = {},
    ): Promise<Page<Workout>> {
      const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
      const offset = Math.max(filters.offset ?? 0, 0);

      const conditions = [eq(workouts.userId, userId)];
      if (filters.from) conditions.push(gte(workouts.workoutDate, filters.from));
      if (filters.to) conditions.push(lte(workouts.workoutDate, filters.to));
      if (filters.type) {
        conditions.push(
          sql`lower(${workouts.workoutType}) = lower(${filters.type})`,
        );
      }

      const where = and(...conditions);
      const [rows, countRows] = await Promise.all([
        db
          .select()
          .from(workouts)
          .where(where)
          .orderBy(desc(workouts.workoutDate), desc(workouts.createdAt))
          .limit(limit)
          .offset(offset),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(workouts)
          .where(where),
      ]);

      const exMap = await hydrateExercises(rows.map((r) => r.id));
      return {
        items: rows.map((row) => ({
          id: row.id,
          workoutDate: row.workoutDate,
          workoutType: row.workoutType,
          notes: row.notes,
          source: toWorkoutSource(row.source),
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
          exercises: exMap.get(row.id) ?? [],
        })),
        total: countRows[0]?.count ?? 0,
      };
    },

    async appendExercises(
      userId: string,
      workoutId: string,
      exercisesToAppend: WorkoutExerciseInput[],
    ): Promise<Workout | null> {
      const existing = await getById(userId, workoutId);
      if (!existing) return null;

      const maxPos = existing.exercises.reduce(
        (max, ex) => Math.max(max, ex.position),
        -1,
      );
      await insertWorkoutChildren(workoutId, exercisesToAppend, maxPos + 1);
      await db
        .update(workouts)
        .set({ updatedAt: new Date() })
        .where(and(eq(workouts.id, workoutId), eq(workouts.userId, userId)));

      return getById(userId, workoutId);
    },

    async replaceById(
      userId: string,
      workoutId: string,
      input: CreateWorkoutInput,
    ): Promise<Workout | null> {
      const existing = await getById(userId, workoutId);
      if (!existing) return null;

      await db
        .update(workouts)
        .set({
          workoutDate: input.workoutDate,
          workoutType: input.workoutType,
          notes: input.notes ?? null,
          updatedAt: new Date(),
        })
        .where(and(eq(workouts.id, workoutId), eq(workouts.userId, userId)));

      await db
        .delete(workoutExercises)
        .where(eq(workoutExercises.workoutId, workoutId));

      await insertWorkoutChildren(workoutId, input.exercises, 0);
      return getById(userId, workoutId);
    },

    async deleteById(userId: string, workoutId: string): Promise<boolean> {
      const deleted = await db
        .delete(workouts)
        .where(and(eq(workouts.id, workoutId), eq(workouts.userId, userId)))
        .returning({ id: workouts.id });
      return deleted.length > 0;
    },
  };
}
