import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { workoutsRepository } from "../src/db/workouts";

const repo = workoutsRepository(env.DB);

const sample = {
  workoutDate: "2026-11-20",
  workoutType: "push",
  notes: "felt strong",
  exercises: [
    {
      name: "Bench Press",
      muscleGroup: "chest",
      equipment: "barbell",
      sets: [
        { reps: 10, weight: 40, weightUnit: "kg" as const },
        { reps: 10, weight: 40, weightUnit: "kg" as const },
        { reps: 10, weight: 40, weightUnit: "kg" as const },
      ],
    },
    {
      name: "Incline Dumbbell Press",
      equipment: "dumbbell",
      sets: [
        { reps: 12, weight: 15, weightUnit: "kg" as const, notes: "each hand" },
      ],
    },
  ],
};

describe("workoutsRepository.create", () => {
  it("persists the workout with ordered exercises and numbered sets", async () => {
    const workout = await repo.create(sample);

    expect(workout.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(workout.source).toBe("api");
    expect(workout.notes).toBe("felt strong");
    expect(workout.createdAt).toBe(workout.updatedAt);
    expect(workout.exercises.map((e) => e.canonicalName)).toEqual([
      "Bench Press",
      "Incline Dumbbell Press",
    ]);
    expect(workout.exercises.map((e) => e.position)).toEqual([0, 1]);
    expect(workout.exercises[0]?.sets.map((s) => s.setNumber)).toEqual([1, 2, 3]);
    expect(workout.exercises[1]?.sets[0]).toMatchObject({
      reps: 12,
      weight: 15,
      weightUnit: "kg",
      notes: "each hand",
    });

    const fetched = await repo.getById(workout.id);
    expect(fetched).toEqual(workout);
  });

  it("keeps heterogeneous sets as given instead of copying the first set", async () => {
    const workout = await repo.create({
      workoutDate: "2026-11-21",
      workoutType: "push",
      exercises: [
        {
          name: "Overhead Press",
          sets: [
            { reps: 8, weight: 30, weightUnit: "kg" },
            { reps: 6, weight: 35, weightUnit: "kg" },
            { reps: 4, weight: null, weightUnit: null },
          ],
        },
      ],
    });

    expect(workout.exercises[0]?.sets.map((s) => [s.reps, s.weight])).toEqual([
      [8, 30],
      [6, 35],
      [4, null],
    ]);
  });

  it("reuses an exercise by case-insensitive canonical name", async () => {
    const first = await repo.create({
      workoutDate: "2026-11-01",
      workoutType: "pull",
      exercises: [{ name: "Lat Pulldown", sets: [{ reps: 10 }] }],
    });
    const second = await repo.create({
      workoutDate: "2026-11-08",
      workoutType: "pull",
      exercises: [{ name: "lat pulldown", sets: [{ reps: 8 }] }],
    });

    expect(second.exercises[0]?.exerciseId).toBe(first.exercises[0]?.exerciseId);

    const rows = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM exercises",
    ).first<{ total: number }>();
    expect(rows?.total).toBe(1);
  });

  it("handles concurrent creates with the same new exercise", async () => {
    const [first, second] = await Promise.all([
      repo.create({
        workoutDate: "2026-11-01",
        workoutType: "pull",
        exercises: [{ name: "Pull Up", sets: [{ reps: 8 }] }],
      }),
      repo.create({
        workoutDate: "2026-11-02",
        workoutType: "pull",
        exercises: [{ name: "pull up", sets: [{ reps: 10 }] }],
      }),
    ]);

    expect(first.exercises[0]?.exerciseId).toBe(second.exercises[0]?.exerciseId);
    const rows = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM exercises",
    ).first<{ total: number }>();
    expect(rows?.total).toBe(1);
  });

  it("is atomic: a constraint failure leaves no partial rows", async () => {
    await expect(
      repo.create({
        workoutDate: "2026-11-22",
        workoutType: "legs",
        exercises: [
          { name: "Back Squat", sets: [{ reps: 5, weight: 100, weightUnit: "kg" }] },
          { name: "Leg Press", sets: [{ reps: -1 }] },
        ],
      }),
    ).rejects.toThrow();

    const counts = await env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM workouts) AS workouts,
         (SELECT COUNT(*) FROM exercises) AS exercises`,
    ).first<{ workouts: number; exercises: number }>();
    expect(counts).toEqual({ workouts: 0, exercises: 0 });
  });
});

describe("workoutsRepository.list", () => {
  it("filters by date range and type, and paginates with a total", async () => {
    await repo.create({ ...sample, workoutDate: "2026-10-01", workoutType: "push" });
    await repo.create({ ...sample, workoutDate: "2026-10-15", workoutType: "pull" });
    await repo.create({ ...sample, workoutDate: "2026-10-30", workoutType: "push" });

    const push = await repo.list({ limit: 10, offset: 0, workoutType: "push" });
    expect(push.total).toBe(2);
    expect(push.items.map((w) => w.workoutDate)).toEqual([
      "2026-10-30",
      "2026-10-01",
    ]);
    expect(push.items[0]?.exercises).toHaveLength(2);
    expect(push.items[0]?.exercises[0]?.sets).toHaveLength(3);

    const page = await repo.list({ limit: 2, offset: 0 });
    expect(page.total).toBe(3);
    expect(page.items).toHaveLength(2);

    const secondPage = await repo.list({ limit: 2, offset: 2 });
    expect(secondPage.items).toHaveLength(1);

    const ranged = await repo.list({
      limit: 10,
      offset: 0,
      workoutDateFrom: "2026-10-10",
      workoutDateTo: "2026-10-31",
    });
    expect(ranged.items.map((w) => w.workoutDate)).toEqual([
      "2026-10-30",
      "2026-10-15",
    ]);
  });

  it("returns an empty page with a zero total", async () => {
    await expect(repo.list({ limit: 10, offset: 0 })).resolves.toEqual({
      items: [],
      total: 0,
    });
  });
});

describe("workoutsRepository.deleteById", () => {
  it("cascades to workout exercises and sets but keeps exercises", async () => {
    const workout = await repo.create(sample);
    expect(await repo.deleteById(workout.id)).toBe(true);
    expect(await repo.getById(workout.id)).toBeNull();

    const counts = await env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM workout_exercises) AS workout_exercises,
         (SELECT COUNT(*) FROM workout_sets) AS workout_sets,
         (SELECT COUNT(*) FROM exercises) AS exercises`,
    ).first<{ workout_exercises: number; workout_sets: number; exercises: number }>();
    expect(counts).toEqual({ workout_exercises: 0, workout_sets: 0, exercises: 2 });
  });

  it("returns false for an unknown id", async () => {
    expect(await repo.deleteById(crypto.randomUUID())).toBe(false);
  });
});

describe("workoutsRepository.appendExercises and replaceById", () => {
  it("appends sets to an existing exercise and adds new exercises", async () => {
    const workout = await repo.create({
      workoutDate: "2026-11-27",
      workoutType: "push",
      exercises: [
        {
          name: "Bench Press",
          sets: [{ reps: 10, weight: 40, weightUnit: "kg" }],
        },
      ],
    });

    const updated = await repo.appendExercises(workout.id, [
      {
        name: "bench press",
        sets: [{ reps: 8, weight: 45, weightUnit: "kg" }],
      },
      {
        name: "Lateral Raise",
        sets: [{ reps: 15, weight: 10, weightUnit: "kg" }],
      },
    ]);

    expect(updated?.exercises).toHaveLength(2);
    expect(updated?.exercises[0]?.sets.map((s) => [s.setNumber, s.weight])).toEqual([
      [1, 40],
      [2, 45],
    ]);
    expect(updated?.exercises[1]?.canonicalName).toBe("Lateral Raise");
    expect(updated?.exercises[1]?.position).toBe(1);
  });

  it("replaces workout fields and exercises atomically", async () => {
    const workout = await repo.create(sample);
    const replaced = await repo.replaceById(workout.id, {
      workoutType: "upper",
      notes: "corrected",
      exercises: [
        {
          name: "Bench Press",
          sets: [{ reps: 10, weight: 45, weightUnit: "kg" }],
        },
      ],
    });

    expect(replaced?.workoutType).toBe("upper");
    expect(replaced?.notes).toBe("corrected");
    expect(replaced?.exercises).toHaveLength(1);
    expect(replaced?.exercises[0]?.sets[0]?.weight).toBe(45);
    expect(await repo.replaceById(crypto.randomUUID(), { workoutType: "push" })).toBeNull();
  });
});
