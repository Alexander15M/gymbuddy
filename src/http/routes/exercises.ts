import { Hono } from "hono";
import { exercisesRepository } from "../../db/exercises";
import { apiKeyAuth } from "../middleware/auth";
import { ok } from "../response";
import { listExercisesQuerySchema } from "../schemas";
import { readQuery } from "../validation";

export const exercises = new Hono<{ Bindings: Env }>();

exercises.use("*", apiKeyAuth);

exercises.get("/", async (c) => {
  const query = readQuery(c, listExercisesQuerySchema);
  if (!query.ok) return query.response;

  const limit = query.data.limit ?? 20;
  const offset = query.data.offset ?? 0;

  const page = await exercisesRepository(c.env.DB).list({
    limit,
    offset,
    ...(query.data.search !== undefined ? { search: query.data.search } : {}),
  });

  return ok(c, { ...page, limit, offset });
});
