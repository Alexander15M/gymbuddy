import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { inboxRepository } from "../src/db/inbox";
import worker, { createApp, runRetentionCleanup } from "../src/index";

const BASE = "http://example.com";

describe("operations: rate limiting, request IDs, and retention cron", () => {
  it("attaches X-Request-Id to responses", async () => {
    const app = createApp();
    const res = await app.fetch(new Request(`${BASE}/api/v1/health`), env);

    expect(res.status).toBe(200);
    expect(res.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("enforces rate limits with 429 and Retry-After, then resets after window", async () => {
    let now = 1_000_000;
    const app = createApp({
      apiRateLimit: { limit: 2, windowMs: 10_000, nowFn: () => now },
    });

    const headers = {
      "X-API-Key": "test-api-key",
      "CF-Connecting-IP": "203.0.113.10",
    };

    const r1 = await app.fetch(
      new Request(`${BASE}/api/v1/workouts`, { headers }),
      env,
    );
    const r2 = await app.fetch(
      new Request(`${BASE}/api/v1/workouts`, { headers }),
      env,
    );
    const r3 = await app.fetch(
      new Request(`${BASE}/api/v1/workouts`, { headers }),
      env,
    );

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(Number(r3.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(await r3.json()).toEqual({
      error: {
        code: "rate_limited",
        message: "Too many requests. Please try again later.",
      },
    });

    // Health stays unthrottled.
    const health = await app.fetch(
      new Request(`${BASE}/api/v1/health`, {
        headers: { "CF-Connecting-IP": "203.0.113.10" },
      }),
      env,
    );
    expect(health.status).toBe(200);

    // Advance past the window: requests succeed again.
    now += 10_001;
    const r4 = await app.fetch(
      new Request(`${BASE}/api/v1/workouts`, { headers }),
      env,
    );
    expect(r4.status).toBe(200);
  });

  it("purges expired inbox_messages during retention cleanup and scheduled runs", async () => {
    const inbox = inboxRepository(env.DB);
    await inbox.tryCreate({
      telegramUpdateId: 901,
      messageId: 1,
      now: new Date("2020-01-01T00:00:00.000Z"),
    });
    await inbox.tryCreate({
      telegramUpdateId: 902,
      messageId: 2,
      now: new Date(),
    });

    const deleted = await runRetentionCleanup(env.DB);
    expect(deleted).toBe(1);
    expect(await inbox.getByUpdateId(901)).toBeNull();
    expect(await inbox.getByUpdateId(902)).not.toBeNull();

    // Verify scheduled() wires into waitUntil cleanly.
    await inbox.tryCreate({
      telegramUpdateId: 903,
      messageId: 3,
      now: new Date("2020-01-02T00:00:00.000Z"),
    });
    const pending: Promise<unknown>[] = [];
    await worker.scheduled(
      {} as ScheduledController,
      env,
      { waitUntil: (p: Promise<unknown>) => pending.push(p) } as unknown as ExecutionContext,
    );
    await Promise.all(pending);
    expect(await inbox.getByUpdateId(903)).toBeNull();
  });
});
