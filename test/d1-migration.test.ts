import { describe, expect, it } from "vitest";
import { parseD1ExportSql, parseSqlTuple } from "../scripts/d1-export-parser";

describe("D1 export SQL parser", () => {
  it("parses SQLite tuples with escaped quotes, NULLs, and floats", () => {
    const tuple = parseSqlTuple(
      `'id-1', 'Farmer''s Walk; test', NULL, 12, 22.5, 'kg'`,
    );
    expect(tuple).toEqual([
      "id-1",
      "Farmer's Walk; test",
      null,
      12,
      22.5,
      "kg",
    ]);
  });

  it("extracts exercises, workouts, workout_exercises, workout_sets, and telegram_sessions", () => {
    const sql = `
PRAGMA foreign_keys=OFF;
CREATE TABLE workouts (id TEXT PRIMARY KEY);
INSERT INTO "exercises" VALUES('ex-1','Bench Press','chest','barbell','2026-10-01T00:00:00Z');
INSERT INTO workouts VALUES('wo-1','2026-10-01','push','Felt strong; PR!','telegram','2026-10-01T12:00:00Z','2026-10-01T12:05:00Z');
INSERT INTO "workout_exercises" VALUES('we-1','wo-1','ex-1',0);
INSERT INTO "workout_sets" VALUES('ws-1','we-1',1,8,80.0,'kg',NULL);
INSERT INTO "workout_sets" VALUES('ws-2','we-1',2,NULL,NULL,NULL,'bodyweight / AMRAP');
INSERT INTO "telegram_sessions" VALUES(123456,'wo-1',NULL,NULL,NULL,'2026-10-01T12:05:00Z');
`;
    const dump = parseD1ExportSql(sql);

    expect(dump.exercises).toHaveLength(1);
    expect(dump.exercises[0]?.canonicalName).toBe("Bench Press");

    expect(dump.workouts).toHaveLength(1);
    expect(dump.workouts[0]).toMatchObject({
      id: "wo-1",
      workoutDate: "2026-10-01",
      workoutType: "push",
      notes: "Felt strong; PR!",
      source: "telegram",
    });

    expect(dump.workoutExercises).toHaveLength(1);
    expect(dump.workoutSets).toEqual([
      {
        id: "ws-1",
        workoutExerciseId: "we-1",
        setNumber: 1,
        reps: 8,
        weight: 80,
        weightUnit: "kg",
        notes: null,
      },
      {
        id: "ws-2",
        workoutExerciseId: "we-1",
        setNumber: 2,
        reps: null,
        weight: null,
        weightUnit: null,
        notes: "bodyweight / AMRAP",
      },
    ]);

    expect(dump.telegramSessions).toHaveLength(1);
    expect(dump.telegramSessions[0]?.chatId).toBe(123456);
  });
});
