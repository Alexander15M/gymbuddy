import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { exercisesRepository } from "../src/db/exercises";
import { workoutsRepository } from "../src/db/workouts";

const exercises = exercisesRepository(env.DB);
const workouts = workoutsRepository(env.DB);

describe("exercisesRepository.list", () => {
  it("lists exercises alphabetically with pagination", async () => {
    await workouts.create({
      workoutDate: "2026-11-01",
      workoutType: "push",
      exercises: [
        { name: "Overhead Press", equipment: "barbell", sets: [] },
        { name: "Bench Press", muscleGroup: "chest", sets: [] },
      ],
    });

    const page = await exercises.list({ limit: 1, offset: 0 });
    expect(page.total).toBe(2);
    expect(page.items[0]).toMatchObject({
      canonicalName: "Bench Press",
      muscleGroup: "chest",
    });

    const second = await exercises.list({ limit: 1, offset: 1 });
    expect(second.items[0]?.canonicalName).toBe("Overhead Press");
  });

  it("searches by name", async () => {
    await workouts.create({
      workoutDate: "2026-11-02",
      workoutType: "pull",
      exercises: [
        { name: "Barbell Row", sets: [] },
        { name: "Face Pull", sets: [] },
      ],
    });

    const page = await exercises.list({ limit: 10, offset: 0, search: "row" });
    expect(page.total).toBe(1);
    expect(page.items[0]?.canonicalName).toBe("Barbell Row");
  });

  it("escapes LIKE wildcard characters in search", async () => {
    await workouts.create({
      workoutDate: "2026-11-02",
      workoutType: "pull",
      exercises: [
        { name: "100% Pushup", sets: [] },
        { name: "1000m Row", sets: [] },
      ],
    });

    const page = await exercises.list({ limit: 10, offset: 0, search: "100%" });
    expect(page.total).toBe(1);
    expect(page.items[0]?.canonicalName).toBe("100% Pushup");
  });
});
