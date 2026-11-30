import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { workoutsRepository } from "../src/db/workouts";
import type { WorkoutExtractor } from "../src/domain/extraction";
import type { TelegramClient } from "../src/telegram/client";
import {
  formatWeeklySummaryFallback,
  localIsoDate,
  runWeeklySummary,
} from "../src/telegram/weeklySummary";

describe("weekly companion summary", () => {
  it("computes local ISO date using UTC offset", () => {
    // 2026-11-30T01:00:00Z is still Sunday 2026-11-29 at 21:00 in UTC-4.
    expect(localIsoDate(new Date("2026-11-30T01:00:00.000Z"), -4)).toBe(
      "2026-11-29",
    );
    // Sunday 2026-11-29T22:00:00Z is Sunday 18:00 in UTC-4.
    expect(localIsoDate(new Date("2026-11-29T22:00:00.000Z"), -4)).toBe(
      "2026-11-29",
    );
  });

  it("sends a phrased Spanish weekly summary with current and previous week data", async () => {
    const workouts = workoutsRepository(env.DB);
    await workouts.create({
      workoutDate: "2026-11-27",
      workoutType: "push",
      exercises: [
        {
          name: "Bench Press",
          muscleGroup: "chest",
          sets: [
            { reps: 10, weight: 40, weightUnit: "kg" },
            { reps: 10, weight: 40, weightUnit: "kg" },
          ],
        },
      ],
    });

    const sendMessage = vi.fn<TelegramClient["sendMessage"]>(async () => ({
      messageId: 1,
    }));
    const phraseWeeklySummary = vi.fn<
      NonNullable<WorkoutExtractor["phraseWeeklySummary"]>
    >(async (report) => {
      expect(report.currentWeek.workoutCount).toBe(1);
      expect(report.currentWeek.byMuscleGroup).toEqual([
        { muscleGroup: "chest", sets: 2 },
      ]);
      return "Resumen de tu semana: 1 sesión y 2 series de pecho.";
    });

    const result = await runWeeklySummary(env, {
      now: new Date("2026-11-29T22:00:00.000Z"),
      createTelegramClient: () => ({ sendMessage }),
      createWorkoutExtractor: () => ({
        extract: vi.fn(),
        phraseWeeklySummary,
      }),
    });

    expect(result).toEqual({ sent: true });
    expect(phraseWeeklySummary).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(
      1001,
      "Resumen de tu semana: 1 sesión y 2 series de pecho.",
    );
  });

  it("falls back to a calm Spanish message on zero-workout weeks or LLM errors", async () => {
    const sendMessage = vi.fn<TelegramClient["sendMessage"]>(async () => ({
      messageId: 2,
    }));

    const result = await runWeeklySummary(env, {
      now: new Date("2026-11-29T22:00:00.000Z"),
      createTelegramClient: () => ({ sendMessage }),
      createWorkoutExtractor: () => ({
        extract: vi.fn(),
        phraseWeeklySummary: async () => {
          throw new Error("OpenRouter timeout");
        },
      }),
    });

    expect(result).toEqual({ sent: true });
    expect(sendMessage).toHaveBeenCalledWith(
      1001,
      expect.stringContaining("no hubo entrenamientos registrados esta semana"),
    );

    const fallback = formatWeeklySummaryFallback({
      currentWeek: {
        fromDate: "2026-11-23",
        toDate: "2026-11-29",
        workoutCount: 0,
        totalSets: 0,
        byExercise: [],
        byMuscleGroup: [],
      },
      previousWeek: {
        fromDate: "2026-11-16",
        toDate: "2026-11-22",
        workoutCount: 0,
        totalSets: 0,
        byMuscleGroup: [],
      },
    });
    expect(fallback).toContain("no hubo entrenamientos registrados");
  });

  it("skips sending when WEEKLY_SUMMARY_ENABLED is false", async () => {
    const sendMessage = vi.fn<TelegramClient["sendMessage"]>(async () => ({
      messageId: 3,
    }));

    const result = await runWeeklySummary(
      { ...env, WEEKLY_SUMMARY_ENABLED: "false" },
      {
        now: new Date("2026-11-29T22:00:00.000Z"),
        createTelegramClient: () => ({ sendMessage }),
      },
    );

    expect(result).toEqual({ sent: false, reason: "disabled" });
    expect(sendMessage).not.toHaveBeenCalled();
  });
});
