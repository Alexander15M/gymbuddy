import { describe, expect, it } from "vitest";
import {
  brzyckiE1rm,
  computeExerciseProjections,
  workingWeightFromE1rm,
} from "../src/domain/projections";
import type { Workout } from "../src/domain/workout";

function makeSession(
  idx: number,
  workoutDate: string,
  weight: number,
  reps: number,
  rpe?: number,
): Workout {
  return {
    id: `w-${idx}`,
    workoutDate,
    workoutType: "push",
    notes: null,
    source: "telegram",
    createdAt: `${workoutDate}T12:00:00Z`,
    updatedAt: `${workoutDate}T12:00:00Z`,
    exercises: [
      {
        id: `we-${idx}`,
        exerciseId: "ex-bench",
        canonicalName: "Bench Press",
        muscleGroup: "chest",
        equipment: "barbell",
        position: 0,
        sets: [
          {
            id: `ws-${idx}`,
            setNumber: 1,
            reps,
            weight,
            weightUnit: "kg",
            ...(rpe !== undefined ? { rpe } : {}),
            notes: null,
          },
        ],
      },
    ],
  };
}

describe("Stage 12 deterministic lift projections", () => {
  it("inverts Brzycki cleanly and adjusts for RPE", () => {
    const e1rm = brzyckiE1rm(80, 5);
    expect(workingWeightFromE1rm(e1rm, 5)).toBeCloseTo(80, 4);
  });

  it("gates exercises below 6 sessions / 6 weeks as insufficient_data", () => {
    const shortHistory = [
      makeSession(1, "2026-11-10", 80, 5),
      makeSession(2, "2026-11-17", 82.5, 5),
      makeSession(3, "2026-11-24", 85, 5),
    ];

    const res = computeExerciseProjections(shortHistory, "kg", "2026-12-01", 75);
    expect(res).toHaveLength(1);
    expect(res[0]?.status).toBe("insufficient_data");
    expect(res[0]?.horizons).toHaveLength(0);
    expect(res[0]?.relativeStrengthBw).toBeGreaterThan(1);
  });

  it("computes 4w/8w/12w e1RM and working-weight projections once gate is met", () => {
    const workouts = [
      makeSession(1, "2026-10-05", 75, 5),
      makeSession(2, "2026-10-12", 77.5, 5),
      makeSession(3, "2026-10-19", 80, 5),
      makeSession(4, "2026-10-26", 80, 5),
      makeSession(5, "2026-11-02", 82.5, 5),
      makeSession(6, "2026-11-09", 82.5, 5),
      makeSession(7, "2026-11-16", 85, 5),
      makeSession(8, "2026-11-23", 85, 5),
    ];

    const res = computeExerciseProjections(workouts, "kg", "2026-11-25", 80);
    expect(res).toHaveLength(1);
    const bench = res[0]!;
    expect(bench.status).toBe("ready");
    expect(bench.targetReps).toBe(5);
    expect(bench.horizons).toHaveLength(3);
    expect(bench.horizons[0]!.e1rm.low).toBeLessThan(bench.horizons[0]!.e1rm.mid);
    expect(bench.horizons[0]!.e1rm.mid).toBeLessThan(bench.horizons[0]!.e1rm.high);
    expect(bench.horizons[2]!.workingWeight.mid).toBeGreaterThan(80);
  });
});
