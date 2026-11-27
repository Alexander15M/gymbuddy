import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeAll, beforeEach } from "vitest";

beforeAll(async () => {
  const bindings = env as unknown as { TEST_MIGRATIONS: D1Migration[] };
  await applyD1Migrations(env.DB, bindings.TEST_MIGRATIONS);
});

// The plugin shares storage across tests in a file, so reset explicitly.
beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM telegram_sessions"),
    env.DB.prepare("DELETE FROM inbox_messages"),
    env.DB.prepare("DELETE FROM workout_sets"),
    env.DB.prepare("DELETE FROM workout_exercises"),
    env.DB.prepare("DELETE FROM workouts"),
    env.DB.prepare("DELETE FROM exercises"),
  ]);
});
