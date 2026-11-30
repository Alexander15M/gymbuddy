import { Hono } from "hono";
import { inboxRepository } from "./db/inbox";
import { requestLogger } from "./http/middleware/logging";
import { createRateLimit } from "./http/middleware/rateLimit";
import { fail } from "./http/response";
import { exercises } from "./http/routes/exercises";
import { health } from "./http/routes/health";
import {
  createTelegramRoutes,
  type TelegramClientFactory,
  type WorkoutExtractorFactory,
} from "./http/routes/telegram";
import { workouts } from "./http/routes/workouts";
import { runWeeklySummary } from "./telegram/weeklySummary";

export const RETENTION_CRON = "0 3 * * *";

export interface AppDeps {
  createTelegramClient?: TelegramClientFactory;
  createWorkoutExtractor?: WorkoutExtractorFactory;
  apiRateLimit?: { limit: number; windowMs: number; nowFn?: () => number };
  telegramRateLimit?: { limit: number; windowMs: number; nowFn?: () => number };
}

export function createApp(deps: AppDeps = {}) {
  const app = new Hono<{ Bindings: Env }>();

  app.use("*", requestLogger);

  app.route("/api/v1/health", health);

  const apiLimiter = createRateLimit(
    deps.apiRateLimit ?? { limit: 120, windowMs: 60_000 },
  );
  app.use("/api/v1/workouts/*", apiLimiter);
  app.use("/api/v1/exercises/*", apiLimiter);

  const telegramLimiter = createRateLimit(
    deps.telegramRateLimit ?? { limit: 60, windowMs: 60_000 },
  );
  app.use("/telegram/*", telegramLimiter);

  app.route("/api/v1/workouts", workouts);
  app.route("/api/v1/exercises", exercises);
  app.route(
    "/telegram",
    createTelegramRoutes(deps.createTelegramClient, deps.createWorkoutExtractor),
  );

  app.notFound((c) => fail(c, 404, "not_found", "Route not found."));

  app.onError((err, c) => {
    // Log the error name only: messages could contain personal data.
    console.error(
      JSON.stringify({ level: "error", event: "unhandled", name: err.name }),
    );
    return fail(c, 500, "internal_error", "Internal server error.");
  });

  return app;
}

export async function runRetentionCleanup(
  db: D1Database,
  now: Date = new Date(),
): Promise<number> {
  const deleted = await inboxRepository(db).deleteExpired(now);
  console.log(
    JSON.stringify({
      level: "info",
      event: "retention_cleanup",
      deleted,
    }),
  );
  return deleted;
}

const app = createApp();

export default {
  fetch: app.fetch,
  async scheduled(
    controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    if (!controller.cron || controller.cron === RETENTION_CRON) {
      ctx.waitUntil(runRetentionCleanup(env.DB));
      return;
    }
    ctx.waitUntil(runWeeklySummary(env));
  },
};
