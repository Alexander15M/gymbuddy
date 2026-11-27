import { Hono } from "hono";
import { fail } from "./http/response";
import { exercises } from "./http/routes/exercises";
import { health } from "./http/routes/health";
import {
  createTelegramRoutes,
  type TelegramClientFactory,
  type WorkoutExtractorFactory,
} from "./http/routes/telegram";
import { workouts } from "./http/routes/workouts";

export interface AppDeps {
  createTelegramClient?: TelegramClientFactory;
  createWorkoutExtractor?: WorkoutExtractorFactory;
}

export function createApp(deps: AppDeps = {}) {
  const app = new Hono<{ Bindings: Env }>();

  app.route("/api/v1/health", health);
  app.route("/api/v1/workouts", workouts);
  app.route("/api/v1/exercises", exercises);
  app.route(
    "/telegram",
    createTelegramRoutes(deps.createTelegramClient, deps.createWorkoutExtractor),
  );

  app.notFound((c) => fail(c, 404, "not_found", "Route not found."));

  app.onError((err, c) => {
    // Log the error name only: messages could contain personal data.
    console.error(JSON.stringify({ level: "error", event: "unhandled", name: err.name }));
    return fail(c, 500, "internal_error", "Internal server error.");
  });

  return app;
}

export default createApp();
