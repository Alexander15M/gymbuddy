import { Hono } from "hono";
import { workoutsRepository, type UpdateWorkoutInput } from "../../db/workouts";
import type { CreateWorkoutInput } from "../../domain/workout";
import { apiKeyAuth } from "../middleware/auth";
import { fail, ok } from "../response";
import {
  createWorkoutSchema,
  listWorkoutsQuerySchema,
  updateWorkoutSchema,
  type CreateWorkoutBody,
  type UpdateWorkoutBody,
} from "../schemas";
import { readJson, readQuery } from "../validation";

export const workouts = new Hono<{ Bindings: Env }>();

workouts.use("*", apiKeyAuth);

function toCreateInput(body: CreateWorkoutBody): CreateWorkoutInput {
  return {
    workoutDate: body.workoutDate,
    workoutType: body.workoutType,
    notes: body.notes ?? null,
    exercises: body.exercises.map((exercise) => ({
      name: exercise.name,
      muscleGroup: exercise.muscleGroup ?? null,
      equipment: exercise.equipment ?? null,
      sets: exercise.sets.map((set) => ({
        reps: set.reps ?? null,
        weight: set.weight ?? null,
        weightUnit: set.weightUnit ?? null,
        notes: set.notes ?? null,
      })),
    })),
  };
}

function toUpdateInput(body: UpdateWorkoutBody): UpdateWorkoutInput {
  const patch: UpdateWorkoutInput = {};
  if (body.workoutDate !== undefined) patch.workoutDate = body.workoutDate;
  if (body.workoutType !== undefined) patch.workoutType = body.workoutType;
  if (body.notes !== undefined) patch.notes = body.notes;
  return patch;
}

workouts.get("/", async (c) => {
  const query = readQuery(c, listWorkoutsQuerySchema);
  if (!query.ok) return query.response;

  const limit = query.data.limit ?? 20;
  const offset = query.data.offset ?? 0;

  const page = await workoutsRepository(c.env.DB).list({
    limit,
    offset,
    ...(query.data.from !== undefined ? { workoutDateFrom: query.data.from } : {}),
    ...(query.data.to !== undefined ? { workoutDateTo: query.data.to } : {}),
    ...(query.data.type !== undefined ? { workoutType: query.data.type } : {}),
  });

  return ok(c, { ...page, limit, offset });
});

workouts.post("/", async (c) => {
  const body = await readJson(c, createWorkoutSchema);
  if (!body.ok) return body.response;

  const workout = await workoutsRepository(c.env.DB).create(
    toCreateInput(body.data),
  );
  return ok(c, workout, 201);
});

workouts.get("/:id", async (c) => {
  const workout = await workoutsRepository(c.env.DB).getById(c.req.param("id"));
  if (!workout) return fail(c, 404, "not_found", "Workout not found.");
  return ok(c, workout);
});

workouts.patch("/:id", async (c) => {
  const body = await readJson(c, updateWorkoutSchema);
  if (!body.ok) return body.response;

  const workout = await workoutsRepository(c.env.DB).updateById(
    c.req.param("id"),
    toUpdateInput(body.data),
  );
  if (!workout) return fail(c, 404, "not_found", "Workout not found.");
  return ok(c, workout);
});

workouts.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const deleted = await workoutsRepository(c.env.DB).deleteById(id);
  if (!deleted) return fail(c, 404, "not_found", "Workout not found.");
  return ok(c, { id, deleted: true });
});
