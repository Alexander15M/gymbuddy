export type SqlValue = string | number | null;

export interface D1ExerciseRow {
  id: string;
  canonicalName: string;
  muscleGroup: string | null;
  equipment: string | null;
  createdAt: string;
}

export interface D1WorkoutRow {
  id: string;
  workoutDate: string;
  workoutType: string;
  notes: string | null;
  source: "api" | "telegram";
  createdAt: string;
  updatedAt: string;
}

export interface D1WorkoutExerciseRow {
  id: string;
  workoutId: string;
  exerciseId: string;
  position: number;
}

export interface D1WorkoutSetRow {
  id: string;
  workoutExerciseId: string;
  setNumber: number;
  reps: number | null;
  weight: number | null;
  weightUnit: "kg" | "lb" | null;
  notes: string | null;
}

export interface D1TelegramSessionRow {
  chatId: number;
  lastWorkoutId: string | null;
  pendingClarificationText: string | null;
  pendingClarificationDate: string | null;
  pendingTargetWorkoutId: string | null;
  updatedAt: string;
}

export interface ParsedD1Dump {
  exercises: D1ExerciseRow[];
  workouts: D1WorkoutRow[];
  workoutExercises: D1WorkoutExerciseRow[];
  workoutSets: D1WorkoutSetRow[];
  telegramSessions: D1TelegramSessionRow[];
}

/** Parse a comma-separated SQLite VALUES(...) tuple respecting quoted strings and escaped '' quotes. */
export function parseSqlTuple(tupleText: string): SqlValue[] {
  const values: SqlValue[] = [];
  let i = 0;
  const len = tupleText.length;

  while (i < len) {
    while (i < len && /\s/.test(tupleText[i] ?? "")) i++;
    if (i >= len) break;

    const ch = tupleText[i];
    if (ch === "'") {
      i++;
      let str = "";
      while (i < len) {
        const cur = tupleText[i];
        if (cur === "'" && tupleText[i + 1] === "'") {
          str += "'";
          i += 2;
        } else if (cur === "'") {
          i++;
          break;
        } else {
          str += cur;
          i++;
        }
      }
      values.push(str);
      while (i < len && /\s/.test(tupleText[i] ?? "")) i++;
      if (tupleText[i] === ",") i++;
    } else {
      let token = "";
      while (i < len && tupleText[i] !== ",") {
        token += tupleText[i];
        i++;
      }
      if (tupleText[i] === ",") i++;
      const trimmed = token.trim();
      if (trimmed.toUpperCase() === "NULL") {
        values.push(null);
      } else {
        const num = Number(trimmed);
        values.push(Number.isNaN(num) ? trimmed : num);
      }
    }
  }

  return values;
}

/** Split SQL statements outside of single-quoted string literals. */
function splitSqlStatements(sqlText: string): string[] {
  const statements: string[] = [];
  let current = "";
  let inString = false;

  for (let i = 0; i < sqlText.length; i++) {
    const ch = sqlText[i]!;
    current += ch;
    if (ch === "'") {
      if (inString && sqlText[i + 1] === "'") {
        current += "'";
        i++;
      } else {
        inString = !inString;
      }
    } else if (ch === ";" && !inString) {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = "";
    }
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

const INSERT_RE =
  /^INSERT\s+INTO\s+["`]?([a-zA-Z0-9_]+)["`]?\s+VALUES\s*\(([\s\S]*)\)\s*;?$/i;

function asString(v: SqlValue | undefined, field: string): string {
  if (typeof v !== "string") {
    throw new Error(`Expected string for ${field}, got ${String(v)}`);
  }
  return v;
}

function asNullableString(v: SqlValue | undefined): string | null {
  return typeof v === "string" ? v : null;
}

function asNumber(v: SqlValue | undefined, field: string): number {
  if (typeof v !== "number") {
    throw new Error(`Expected number for ${field}, got ${String(v)}`);
  }
  return v;
}

function asNullableNumber(v: SqlValue | undefined): number | null {
  return typeof v === "number" ? v : null;
}

/** Parse a `wrangler d1 export` SQL file into typed table rows. */
export function parseD1ExportSql(sqlText: string): ParsedD1Dump {
  const dump: ParsedD1Dump = {
    exercises: [],
    workouts: [],
    workoutExercises: [],
    workoutSets: [],
    telegramSessions: [],
  };

  for (const stmt of splitSqlStatements(sqlText)) {
    const match = INSERT_RE.exec(stmt);
    if (!match) continue;

    const table = match[1]!.toLowerCase();
    const row = parseSqlTuple(match[2]!);

    switch (table) {
      case "exercises":
        dump.exercises.push({
          id: asString(row[0], "exercises.id"),
          canonicalName: asString(row[1], "exercises.canonical_name"),
          muscleGroup: asNullableString(row[2]),
          equipment: asNullableString(row[3]),
          createdAt: asString(row[4], "exercises.created_at"),
        });
        break;

      case "workouts": {
        const sourceRaw = asString(row[4], "workouts.source");
        dump.workouts.push({
          id: asString(row[0], "workouts.id"),
          workoutDate: asString(row[1], "workouts.workout_date"),
          workoutType: asString(row[2], "workouts.workout_type"),
          notes: asNullableString(row[3]),
          source: sourceRaw === "telegram" ? "telegram" : "api",
          createdAt: asString(row[5], "workouts.created_at"),
          updatedAt: asString(row[6], "workouts.updated_at"),
        });
        break;
      }

      case "workout_exercises":
        dump.workoutExercises.push({
          id: asString(row[0], "workout_exercises.id"),
          workoutId: asString(row[1], "workout_exercises.workout_id"),
          exerciseId: asString(row[2], "workout_exercises.exercise_id"),
          position: asNumber(row[3], "workout_exercises.position"),
        });
        break;

      case "workout_sets": {
        const unit = asNullableString(row[5]);
        dump.workoutSets.push({
          id: asString(row[0], "workout_sets.id"),
          workoutExerciseId: asString(
            row[1],
            "workout_sets.workout_exercise_id",
          ),
          setNumber: asNumber(row[2], "workout_sets.set_number"),
          reps: asNullableNumber(row[3]),
          weight: asNullableNumber(row[4]),
          weightUnit: unit === "kg" || unit === "lb" ? unit : null,
          notes: asNullableString(row[6]),
        });
        break;
      }

      case "telegram_sessions":
        dump.telegramSessions.push({
          chatId: asNumber(row[0], "telegram_sessions.chat_id"),
          lastWorkoutId: asNullableString(row[1]),
          pendingClarificationText: asNullableString(row[2]),
          pendingClarificationDate: asNullableString(row[3]),
          pendingTargetWorkoutId: asNullableString(row[4]),
          updatedAt: asString(row[5], "telegram_sessions.updated_at"),
        });
        break;

      default:
        break;
    }
  }

  return dump;
}
