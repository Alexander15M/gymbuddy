import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { analyticsRepository, isoWeekRange } from "../src/db/analytics";
import { workoutsRepository } from "../src/db/workouts";

const workouts = workoutsRepository(env.DB);
const analytics = analyticsRepository(env.DB);

describe("analyticsRepository", () => {
  it("computes ISO week ranges (Monday through Sunday)", () => {
    // 2026-11-27 is a Friday -> Mon 2026-11-23 .. Sun 2026-11-29
    expect(isoWeekRange("2026-11-27")).toEqual({
      fromDate: "2026-11-23",
      toDate: "2026-11-29",
    });
    // 2026-11-29 is a Sunday -> Mon 2026-11-23 .. Sun 2026-11-29
    expect(isoWeekRange("2026-11-29")).toEqual({
      fromDate: "2026-11-23",
      toDate: "2026-11-29",
    });
  });

  it("queries workouts by date, last session, heaviest lift, and weekly sets", async () => {
    await workouts.create({
      workoutDate: "2026-11-20",
      workoutType: "push",
      exercises: [
        {
          name: "Bench Press",
          muscleGroup: "chest",
          sets: [
            { reps: 8, weight: 50, weightUnit: "kg" },
            { reps: 6, weight: 55, weightUnit: "kg" },
          ],
        },
      ],
    });
    await workouts.create({
      workoutDate: "2026-11-25",
      workoutType: "legs",
      exercises: [
        {
          name: "Squat",
          muscleGroup: "legs",
          sets: [
            { reps: 5, weight: 100, weightUnit: "kg" },
            { reps: 5, weight: 100, weightUnit: "kg" },
          ],
        },
      ],
    });
    await workouts.create({
      workoutDate: "2026-11-27",
      workoutType: "push",
      exercises: [
        {
          name: "Bench Press",
          muscleGroup: "chest",
          sets: [
            { reps: 10, weight: 45, weightUnit: "kg" },
            { reps: 10, weight: 45, weightUnit: "kg" },
            { reps: 10, weight: 45, weightUnit: "kg" },
          ],
        },
      ],
    });

    // 1. workouts_by_date (today)
    const today = await analytics.runQuery(
      {
        type: "workouts_by_date",
        exerciseName: null,
        workoutType: null,
        fromDate: null,
        toDate: null,
      },
      "2026-11-27",
    );
    expect(today.type).toBe("workouts_by_date");
    if (today.type === "workouts_by_date") {
      expect(today.workouts).toHaveLength(1);
      expect(today.workouts[0]?.workoutDate).toBe("2026-11-27");
    }

    // 2. last_session by exercise
    const lastBench = await analytics.runQuery(
      {
        type: "last_session",
        exerciseName: "bench",
        workoutType: null,
        fromDate: null,
        toDate: null,
      },
      "2026-11-27",
    );
    expect(lastBench.type).toBe("last_session");
    if (lastBench.type === "last_session") {
      expect(lastBench.exerciseSession?.workoutDate).toBe("2026-11-27");
      expect(lastBench.exerciseSession?.sets).toHaveLength(3);
    }

    // 3. heaviest_lift for bench press (should pick 55 kg from Nov 20, not 45 kg from Nov 27)
    const heaviestBench = await analytics.runQuery(
      {
        type: "heaviest_lift",
        exerciseName: "Bench Press",
        workoutType: null,
        fromDate: null,
        toDate: null,
      },
      "2026-11-27",
    );
    expect(heaviestBench.type).toBe("heaviest_lift");
    if (heaviestBench.type === "heaviest_lift") {
      expect(heaviestBench.records[0]).toMatchObject({
        canonicalName: "Bench Press",
        weight: 55,
        weightUnit: "kg",
        reps: 6,
        workoutDate: "2026-11-20",
      });
    }

    // 4. weekly_sets for week of 2026-11-27 (Mon Nov 23..Sun Nov 29 -> Squat 2 sets + Bench 3 sets = 5 sets)
    const weekly = await analytics.runQuery(
      {
        type: "weekly_sets",
        exerciseName: null,
        workoutType: null,
        fromDate: null,
        toDate: null,
      },
      "2026-11-27",
    );
    expect(weekly.type).toBe("weekly_sets");
    if (weekly.type === "weekly_sets") {
      expect(weekly.summary.workoutCount).toBe(2);
      expect(weekly.summary.totalSets).toBe(5);
      expect(weekly.summary.byExercise).toEqual([
        { canonicalName: "Bench Press", muscleGroup: "chest", sets: 3, totalReps: 30 },
        { canonicalName: "Squat", muscleGroup: "legs", sets: 2, totalReps: 10 },
      ]);
      expect(weekly.summary.byMuscleGroup).toEqual([
        { muscleGroup: "chest", sets: 3 },
        { muscleGroup: "legs", sets: 2 },
      ]);
    }

    // 5. weeklyReport compares current week (Nov 23..29) vs previous week (Nov 16..22)
    const report = await analytics.weeklyReport("2026-11-29");
    expect(report.currentWeek.workoutCount).toBe(2);
    expect(report.currentWeek.totalSets).toBe(5);
    expect(report.previousWeek.workoutCount).toBe(1);
    expect(report.previousWeek.totalSets).toBe(2);
    expect(report.previousWeek.byMuscleGroup).toEqual([
      { muscleGroup: "chest", sets: 2 },
    ]);
  });
});
