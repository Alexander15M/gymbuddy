import type {
  CreateWorkoutInput,
  Workout,
  WorkoutExercise,
  WorkoutExerciseInput,
  WorkoutSet,
  WorkoutSource,
} from "../domain/workout";
import type { Page, PageOptions } from "../domain/page";

interface WorkoutRow {
  id: string;
  workout_date: string;
  workout_type: string;
  notes: string | null;
  source: WorkoutSource;
  created_at: string;
  updated_at: string;
}

interface WorkoutExerciseRow {
  id: string;
  workout_id: string;
  exercise_id: string;
  position: number;
  canonical_name: string;
  muscle_group: string | null;
  equipment: string | null;
}

interface WorkoutSetRow {
  id: string;
  workout_exercise_id: string;
  set_number: number;
  reps: number | null;
  weight: number | null;
  weight_unit: "kg" | "lb" | null;
  notes: string | null;
}

export interface ListWorkoutsOptions extends PageOptions {
  workoutDateFrom?: string;
  workoutDateTo?: string;
  workoutType?: string;
}

export interface UpdateWorkoutInput {
  workoutDate?: string;
  workoutType?: string;
  notes?: string | null;
}

export interface ReplaceWorkoutInput extends UpdateWorkoutInput {
  exercises?: WorkoutExerciseInput[];
}

function toWorkoutSet(row: WorkoutSetRow): WorkoutSet {
  return {
    id: row.id,
    setNumber: row.set_number,
    reps: row.reps,
    weight: row.weight,
    weightUnit: row.weight_unit,
    notes: row.notes,
  };
}

function groupBy<T>(rows: T[], keyOf: (row: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const list = map.get(key);
    if (list) list.push(row);
    else map.set(key, [row]);
  }
  return map;
}

function hydrateWithMaps(
  workout: WorkoutRow,
  exerciseRows: WorkoutExerciseRow[],
  setsByExercise: Map<string, WorkoutSet[]>,
): Workout {
  const exercises: WorkoutExercise[] = exerciseRows.map((row) => ({
    id: row.id,
    exerciseId: row.exercise_id,
    canonicalName: row.canonical_name,
    muscleGroup: row.muscle_group,
    equipment: row.equipment,
    position: row.position,
    sets: setsByExercise.get(row.id) ?? [],
  }));

  return {
    id: workout.id,
    workoutDate: workout.workout_date,
    workoutType: workout.workout_type,
    notes: workout.notes,
    source: workout.source,
    createdAt: workout.created_at,
    updatedAt: workout.updated_at,
    exercises,
  };
}

function hydrate(
  workout: WorkoutRow,
  exerciseRows: WorkoutExerciseRow[],
  setRows: WorkoutSetRow[],
): Workout {
  const setsByExercise = new Map<string, WorkoutSet[]>();
  for (const row of setRows) {
    const list = setsByExercise.get(row.workout_exercise_id);
    const set = toWorkoutSet(row);
    if (list) list.push(set);
    else setsByExercise.set(row.workout_exercise_id, [set]);
  }
  return hydrateWithMaps(workout, exerciseRows, setsByExercise);
}

const EXERCISE_SELECT = `
  SELECT we.id, we.workout_id, we.exercise_id, we.position,
         e.canonical_name, e.muscle_group, e.equipment
  FROM workout_exercises we
  JOIN exercises e ON e.id = we.exercise_id`;

function placeholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

const IN_CHUNK_SIZE = 50;

export function workoutsRepository(db: D1Database) {
  async function getById(id: string): Promise<Workout | null> {
    const [workoutResult, exerciseResult, setResult] = (await db.batch([
      db.prepare("SELECT * FROM workouts WHERE id = ?").bind(id),
      db
        .prepare(`${EXERCISE_SELECT} WHERE we.workout_id = ? ORDER BY we.position`)
        .bind(id),
      db
        .prepare(
          `SELECT ws.* FROM workout_sets ws
           JOIN workout_exercises we ON we.id = ws.workout_exercise_id
           WHERE we.workout_id = ?
           ORDER BY we.position, ws.set_number`,
        )
        .bind(id),
    ])) as [
      D1Result<WorkoutRow>,
      D1Result<WorkoutExerciseRow>,
      D1Result<WorkoutSetRow>,
    ];

    const workout = workoutResult.results[0];
    if (!workout) return null;
    return hydrate(workout, exerciseResult.results, setResult.results);
  }

  async function buildExerciseStatements(
    workoutId: string,
    exercises: WorkoutExerciseInput[],
    now: string,
    startPosition = 0,
  ): Promise<D1PreparedStatement[]> {
    const normalized: WorkoutExerciseInput[] = exercises.map((exercise) => {
      const name = exercise.name.trim();
      if (!name) throw new Error("exercise name must not be empty");
      return { ...exercise, name };
    });

    const statements: D1PreparedStatement[] = [];
    const uniqueNames = [...new Set(normalized.map((e) => e.name))];
    const knownKeys = new Set<string>();

    for (const nameChunk of chunk(uniqueNames, IN_CHUNK_SIZE)) {
      const existing = await db
        .prepare(
          `SELECT canonical_name FROM exercises
           WHERE canonical_name COLLATE NOCASE IN (${placeholders(nameChunk.length)})`,
        )
        .bind(...nameChunk)
        .all<{ canonical_name: string }>();

      for (const row of existing.results) {
        knownKeys.add(row.canonical_name.toLowerCase());
      }
    }

    for (const exercise of normalized) {
      const key = exercise.name.toLowerCase();
      if (knownKeys.has(key)) continue;

      knownKeys.add(key);
      statements.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO exercises (id, canonical_name, muscle_group, equipment, created_at)
             VALUES (?, ?, ?, ?, ?)`,
          )
          .bind(
            crypto.randomUUID(),
            exercise.name,
            exercise.muscleGroup ?? null,
            exercise.equipment ?? null,
            now,
          ),
      );
    }

    normalized.forEach((exercise, offset) => {
      const workoutExerciseId = crypto.randomUUID();
      const position = startPosition + offset;

      // Subquery resolves the surviving exercise row even if a concurrent request inserted it first.
      statements.push(
        db
          .prepare(
            `INSERT INTO workout_exercises (id, workout_id, exercise_id, position)
             VALUES (?, ?, (SELECT id FROM exercises WHERE canonical_name = ? COLLATE NOCASE), ?)`,
          )
          .bind(workoutExerciseId, workoutId, exercise.name, position),
      );

      exercise.sets.forEach((set, index) => {
        statements.push(
          db
            .prepare(
              `INSERT INTO workout_sets
                 (id, workout_exercise_id, set_number, reps, weight, weight_unit, notes)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              crypto.randomUUID(),
              workoutExerciseId,
              index + 1,
              set.reps ?? null,
              set.weight ?? null,
              set.weightUnit ?? null,
              set.notes ?? null,
            ),
        );
      });
    });

    return statements;
  }

  return {
    getById,

    async create(input: CreateWorkoutInput): Promise<Workout> {
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const source: WorkoutSource = input.source ?? "api";

      const exerciseStatements = await buildExerciseStatements(
        id,
        input.exercises,
        now,
      );

      await db.batch([
        db
          .prepare(
            `INSERT INTO workouts (id, workout_date, workout_type, notes, source, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            input.workoutDate,
            input.workoutType,
            input.notes ?? null,
            source,
            now,
            now,
          ),
        ...exerciseStatements,
      ]);

      const created = await getById(id);
      if (!created) throw new Error("workout disappeared after insert");
      return created;
    },

    async appendExercises(
      id: string,
      exercises: WorkoutExerciseInput[],
    ): Promise<Workout | null> {
      const existing = await getById(id);
      if (!existing) return null;

      const now = new Date().toISOString();
      const byName = new Map(
        existing.exercises.map((ex) => [ex.canonicalName.toLowerCase(), ex]),
      );
      const nextSetNumberByExercise = new Map(
        existing.exercises.map((ex) => [
          ex.id,
          ex.sets.reduce((max, s) => Math.max(max, s.setNumber), 0) + 1,
        ]),
      );

      const statements: D1PreparedStatement[] = [
        db
          .prepare("UPDATE workouts SET updated_at = ? WHERE id = ?")
          .bind(now, id),
      ];
      const newExercises: WorkoutExerciseInput[] = [];

      for (const exercise of exercises) {
        const name = exercise.name.trim();
        if (!name) throw new Error("exercise name must not be empty");
        const matched = byName.get(name.toLowerCase());
        if (matched) {
          let nextSetNumber = nextSetNumberByExercise.get(matched.id) ?? 1;
          for (const set of exercise.sets) {
            statements.push(
              db
                .prepare(
                  `INSERT INTO workout_sets
                     (id, workout_exercise_id, set_number, reps, weight, weight_unit, notes)
                   VALUES (?, ?, ?, ?, ?, ?, ?)`,
                )
                .bind(
                  crypto.randomUUID(),
                  matched.id,
                  nextSetNumber++,
                  set.reps ?? null,
                  set.weight ?? null,
                  set.weightUnit ?? null,
                  set.notes ?? null,
                ),
            );
          }
          nextSetNumberByExercise.set(matched.id, nextSetNumber);
        } else {
          newExercises.push({ ...exercise, name });
        }
      }

      if (newExercises.length > 0) {
        const startPosition =
          existing.exercises.reduce((max, ex) => Math.max(max, ex.position), -1) +
          1;
        statements.push(
          ...(await buildExerciseStatements(id, newExercises, now, startPosition)),
        );
      }

      await db.batch(statements);
      return getById(id);
    },

    async replaceById(
      id: string,
      patch: ReplaceWorkoutInput,
    ): Promise<Workout | null> {
      const existing = await db
        .prepare("SELECT id FROM workouts WHERE id = ?")
        .bind(id)
        .first<{ id: string }>();
      if (!existing) return null;

      const now = new Date().toISOString();
      const assignments: string[] = [];
      const params: (string | null)[] = [];

      if (patch.workoutDate !== undefined) {
        assignments.push("workout_date = ?");
        params.push(patch.workoutDate);
      }
      if (patch.workoutType !== undefined) {
        assignments.push("workout_type = ?");
        params.push(patch.workoutType);
      }
      if (patch.notes !== undefined) {
        assignments.push("notes = ?");
        params.push(patch.notes);
      }
      assignments.push("updated_at = ?");
      params.push(now, id);

      const statements: D1PreparedStatement[] = [
        db
          .prepare(`UPDATE workouts SET ${assignments.join(", ")} WHERE id = ?`)
          .bind(...params),
      ];

      if (patch.exercises !== undefined) {
        statements.push(
          db.prepare("DELETE FROM workout_exercises WHERE workout_id = ?").bind(id),
        );
        statements.push(
          ...(await buildExerciseStatements(id, patch.exercises, now)),
        );
      }

      await db.batch(statements);
      return getById(id);
    },

    async list(options: ListWorkoutsOptions): Promise<Page<Workout>> {
      const filters: string[] = [];
      const params: (string | number)[] = [];

      if (options.workoutDateFrom) {
        filters.push("workout_date >= ?");
        params.push(options.workoutDateFrom);
      }
      if (options.workoutDateTo) {
        filters.push("workout_date <= ?");
        params.push(options.workoutDateTo);
      }
      if (options.workoutType) {
        filters.push("workout_type = ?");
        params.push(options.workoutType);
      }

      const where = filters.length > 0 ? `WHERE ${filters.join(" AND ")}` : "";

      const [workoutResult, countResult] = (await db.batch([
        db
          .prepare(
            `SELECT * FROM workouts ${where}
             ORDER BY workout_date DESC, created_at DESC
             LIMIT ? OFFSET ?`,
          )
          .bind(...params, options.limit, options.offset),
        db
          .prepare(`SELECT COUNT(*) AS total FROM workouts ${where}`)
          .bind(...params),
      ])) as [D1Result<WorkoutRow>, D1Result<{ total: number }>];

      const workoutRows = workoutResult.results;
      const total = countResult.results[0]?.total ?? 0;
      if (workoutRows.length === 0) return { items: [], total };

      const idChunks = chunk(
        workoutRows.map((row) => row.id),
        IN_CHUNK_SIZE,
      );
      const batchStatements: D1PreparedStatement[] = [];
      for (const idChunk of idChunks) {
        const idList = placeholders(idChunk.length);
        batchStatements.push(
          db
            .prepare(
              `${EXERCISE_SELECT}
               WHERE we.workout_id IN (${idList})
               ORDER BY we.workout_id, we.position`,
            )
            .bind(...idChunk),
          db
            .prepare(
              `SELECT ws.* FROM workout_sets ws
               JOIN workout_exercises we ON we.id = ws.workout_exercise_id
               WHERE we.workout_id IN (${idList})
               ORDER BY we.workout_id, we.position, ws.set_number`,
            )
            .bind(...idChunk),
        );
      }

      const batchResults = await db.batch(batchStatements);
      const exerciseRows: WorkoutExerciseRow[] = [];
      const setRows: WorkoutSetRow[] = [];
      for (let i = 0; i < batchResults.length; i += 2) {
        const exRes = batchResults[i] as D1Result<WorkoutExerciseRow> | undefined;
        const setRes = batchResults[i + 1] as D1Result<WorkoutSetRow> | undefined;
        if (exRes) exerciseRows.push(...exRes.results);
        if (setRes) setRows.push(...setRes.results);
      }

      const exercisesByWorkout = groupBy(exerciseRows, (row) => row.workout_id);
      const setsByExercise = new Map<string, WorkoutSet[]>();
      for (const row of setRows) {
        const list = setsByExercise.get(row.workout_exercise_id);
        const set = toWorkoutSet(row);
        if (list) list.push(set);
        else setsByExercise.set(row.workout_exercise_id, [set]);
      }

      return {
        items: workoutRows.map((workout) =>
          hydrateWithMaps(
            workout,
            exercisesByWorkout.get(workout.id) ?? [],
            setsByExercise,
          ),
        ),
        total,
      };
    },

    async deleteById(id: string): Promise<boolean> {
      const result = await db
        .prepare("DELETE FROM workouts WHERE id = ?")
        .bind(id)
        .run();
      return result.meta.changes > 0;
    },

    async updateById(id: string, patch: UpdateWorkoutInput): Promise<Workout | null> {
      const assignments: string[] = [];
      const params: (string | null)[] = [];

      if (patch.workoutDate !== undefined) {
        assignments.push("workout_date = ?");
        params.push(patch.workoutDate);
      }
      if (patch.workoutType !== undefined) {
        assignments.push("workout_type = ?");
        params.push(patch.workoutType);
      }
      if (patch.notes !== undefined) {
        assignments.push("notes = ?");
        params.push(patch.notes);
      }

      if (assignments.length === 0) return getById(id);

      assignments.push("updated_at = ?");
      params.push(new Date().toISOString(), id);

      const result = await db
        .prepare(`UPDATE workouts SET ${assignments.join(", ")} WHERE id = ?`)
        .bind(...params)
        .run();
      if (result.meta.changes === 0) return null;

      return getById(id);
    },
  };
}

export type WorkoutsRepository = ReturnType<typeof workoutsRepository>;
