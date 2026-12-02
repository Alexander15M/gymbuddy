import { describe, expect, it } from "vitest";
import { computeTonnageSummary, convertWeight } from "../src/domain/tonnage";
import type { Workout } from "../src/domain/workout";

function makeWorkout(
  id: string,
  workoutDate: string,
  sets: Array<{ reps: number | null; weight: number | null; weightUnit: "kg" | "lb" | null }>,
): Workout {
  return {
    id,
    workoutDate,
    workoutType: "push",
    notes: null,
    source: "telegram",
    createdAt: `${workoutDate}T12:00:00Z`,
    updatedAt: `${workoutDate}T12:00:00Z`,
    exercises: [
      {
        id: `${id}-we`,
        exerciseId: "ex-1",
        canonicalName: "Bench Press",
        muscleGroup: "chest",
        equipment: "barbell",
        position: 0,
        sets: sets.map((s, idx) => ({
          id: `${id}-s${idx}`,
          setNumber: idx + 1,
          reps: s.reps,
          weight: s.weight,
          weightUnit: s.weightUnit,
          notes: null,
        })),
      },
    ],
  };
}

describe("Stage 10 deterministic tonnage", () => {
  it("converts kg and lb accurately", () => {
    expect(convertWeight(100, "kg", "kg")).toBe(100);
    expect(convertWeight(100, "lb", "kg")).toBeCloseTo(45.359, 2);
    expect(convertWeight(100, "kg", "lb")).toBeCloseTo(220.462, 2);
  });

  it("computes week, month, all-time tonnage and 8-week trend", () => {
    const workouts: Workout[] = [
      // Current ISO week (2026-11-30..2026-12-06) and December
      makeWorkout("w1", "2026-12-02", [
        { reps: 8, weight: 80, weightUnit: "kg" }, // 640
        { reps: 10, weight: 100, weightUnit: "lb" }, // 453.592...
        { reps: 12, weight: null, weightUnit: null }, // 0 (bodyweight)
      ]),
      // Previous month (November)
      makeWorkout("w2", "2026-11-18", [
        { reps: 5, weight: 100, weightUnit: "kg" }, // 500
      ]),
      // Older than 8 weeks
      makeWorkout("w3", "2026-08-01", [
        { reps: 10, weight: 50, weightUnit: "kg" }, // 500
      ]),
    ];

    const summary = computeTonnageSummary(workouts, "kg", "2026-12-02");

    expect(summary.unit).toBe("kg");
    expect(summary.week).toEqual({
      tonnage: 1093.6,
      workoutCount: 1,
      setCount: 3,
    });
    expect(summary.month).toEqual({
      tonnage: 1093.6,
      workoutCount: 1,
      setCount: 3,
    });
    expect(summary.allTime).toEqual({
      tonnage: 2093.6,
      workoutCount: 3,
      setCount: 5,
    });
    expect(summary.weeklyTrend).toHaveLength(8);
    expect(summary.weeklyTrend[7]).toEqual({
      weekStart: "2026-11-30",
      tonnage: 1093.6,
      workoutCount: 1,
    });
  });
});
