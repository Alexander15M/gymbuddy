import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { inboxRepository } from "../src/db/inbox";
import { workoutsRepository } from "../src/db/workouts";
import type {
  WorkoutExtractionResult,
  WorkoutExtractor,
} from "../src/domain/extraction";
import { createApp } from "../src/index";
import { createTelegramClient, type TelegramClient } from "../src/telegram/client";

const BASE = "http://example.com";
const SECRET = "test-telegram-secret";
const ALLOWED_USER_ID = 1001;

const defaultExtraction: WorkoutExtractionResult = {
  status: "extracted",
  confidence: 0.95,
  workout: {
    workoutDate: null,
    workoutType: "push",
    notes: null,
    exercises: [
      {
        name: "Bench Press",
        muscleGroup: "chest",
        equipment: "barbell",
        sets: [
          { reps: 10, weight: 40, weightUnit: "kg", notes: null },
          { reps: 10, weight: 30, weightUnit: "kg", notes: "drop set" },
        ],
      },
    ],
  },
  clarificationQuestion: null,
};

function makeTextUpdate(overrides: Record<string, unknown> = {}) {
  return {
    update_id: 5001,
    message: {
      message_id: 10,
      from: { id: ALLOWED_USER_ID, first_name: "Alex" },
      chat: { id: 9001, type: "private" },
      date: 1700000000,
      text: "Bench press 2x10 40kg",
    },
    ...overrides,
  };
}

function createFakeTelegram(
  extractResult:
    | WorkoutExtractionResult
    | ((
        ctx: Parameters<WorkoutExtractor["extract"]>[0],
      ) => Promise<WorkoutExtractionResult>) = defaultExtraction,
) {
  const sendMessage = vi.fn<TelegramClient["sendMessage"]>(async () => ({
    messageId: 500,
  }));
  const extract = vi.fn<WorkoutExtractor["extract"]>(async (ctx) =>
    typeof extractResult === "function" ? extractResult(ctx) : extractResult,
  );
  const app = createApp({
    createTelegramClient: () => ({ sendMessage }),
    createWorkoutExtractor: () => ({ extract }),
  });
  return { app, sendMessage, extract };
}

function postWebhook(
  app: { fetch: (req: Request, env: Env) => Response | Promise<Response> },
  body: unknown,
  secret: string | null = SECRET,
  envOverride: Env = env,
) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (secret !== null) {
    headers["X-Telegram-Bot-Api-Secret-Token"] = secret;
  }
  return app.fetch(
    new Request(`${BASE}/telegram/webhook`, {
      method: "POST",
      headers,
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    envOverride,
  );
}

describe("POST /telegram/webhook", () => {
  it("fails closed with 500 when Telegram or LLM secrets are missing or invalid", async () => {
    const { app, sendMessage } = createFakeTelegram();

    for (const override of [
      { ...env, TELEGRAM_WEBHOOK_SECRET: "" },
      { ...env, TELEGRAM_BOT_TOKEN: "" },
      { ...env, TELEGRAM_ALLOWED_USER_ID: "not-a-number" },
      { ...env, TELEGRAM_ALLOWED_USER_ID: "0" },
      { ...env, OPENROUTER_API_KEY: "" },
    ]) {
      const res = await postWebhook(app, makeTextUpdate(), SECRET, override);
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({
        error: {
          code: "server_misconfigured",
          message: "Telegram webhook is not configured.",
        },
      });
    }

    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("rejects missing or invalid webhook secret with 401", async () => {
    for (const secret of [null, "wrong-secret"]) {
      const res = await exports.default.fetch(
        new Request(`${BASE}/telegram/webhook`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(secret ? { "X-Telegram-Bot-Api-Secret-Token": secret } : {}),
          },
          body: JSON.stringify(makeTextUpdate()),
        }),
      );
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({
        error: { code: "unauthorized", message: "Missing or invalid webhook secret." },
      });
    }

    const count = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM inbox_messages",
    ).first<{ total: number }>();
    expect(count?.total).toBe(0);
  });

  it("rejects invalid JSON or malformed update payload with 400", async () => {
    const { app, sendMessage } = createFakeTelegram();

    const invalidJson = await postWebhook(app, "{broken");
    expect(invalidJson.status).toBe(400);

    const invalidUpdate = await postWebhook(app, { message: {} });
    expect(invalidUpdate.status).toBe(400);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("rejects unauthorized senders with 403 without persisting or replying", async () => {
    const { app, sendMessage } = createFakeTelegram();

    const wrongSender = await postWebhook(
      app,
      makeTextUpdate({
        message: {
          message_id: 11,
          from: { id: 9999 },
          chat: { id: 9999, type: "private" },
          text: "Sneaky workout",
        },
      }),
    );
    expect(wrongSender.status).toBe(403);
    expect(await wrongSender.json()).toEqual({
      error: { code: "forbidden", message: "Sender is not allowed." },
    });

    const missingSender = await postWebhook(app, { update_id: 5002 });
    expect(missingSender.status).toBe(403);

    const wrongEditSender = await postWebhook(app, {
      update_id: 5003,
      edited_message: { from: { id: 9999 } },
    });
    expect(wrongEditSender.status).toBe(403);

    expect(sendMessage).not.toHaveBeenCalled();
    const count = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM inbox_messages",
    ).first<{ total: number }>();
    expect(count?.total).toBe(0);
  });

  it("extracts and saves a workout, replies with summary, and marks processed", async () => {
    const { app, sendMessage, extract } = createFakeTelegram();

    const res = await postWebhook(app, makeTextUpdate());
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { status: string; workoutId: string };
    };
    expect(body.data.status).toBe("saved");
    expect(body.data.workoutId).toMatch(/^[0-9a-f-]{36}$/);

    expect(extract).toHaveBeenCalledWith({
      messageText: "Bench press 2x10 40kg",
      messageDate: "2023-11-14",
      targetWorkout: null,
    });

    const saved = await workoutsRepository(env.DB).getById(body.data.workoutId);
    expect(saved?.source).toBe("telegram");
    expect(saved?.workoutDate).toBe("2023-11-14");
    expect(saved?.workoutType).toBe("push");
    expect(saved?.exercises[0]?.canonicalName).toBe("Bench Press");
    expect(saved?.exercises[0]?.sets).toHaveLength(2);

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(
      9001,
      expect.stringContaining("10x30 kg (drop set)"),
      10,
    );

    const stored = await inboxRepository(env.DB).getByUpdateId(5001);
    expect(stored?.status).toBe("processed");
  });

  it("asks for clarification on low-confidence output without saving a workout", async () => {
    const { app, sendMessage } = createFakeTelegram({
      status: "extracted",
      confidence: 0.4,
      workout: defaultExtraction.workout,
      clarificationQuestion: "How many reps did you do?",
    });

    const res = await postWebhook(app, makeTextUpdate({ update_id: 5010 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      data: { status: "clarification_needed" },
    });

    expect(sendMessage).toHaveBeenCalledWith(9001, "How many reps did you do?", 10);
    const workouts = await workoutsRepository(env.DB).list({ limit: 10, offset: 0 });
    expect(workouts.total).toBe(0);
    expect((await inboxRepository(env.DB).getByUpdateId(5010))?.status).toBe(
      "processed",
    );
  });

  it("handles non-workout messages without saving a workout", async () => {
    const { app, sendMessage } = createFakeTelegram({
      status: "not_a_workout",
      confidence: 0.99,
      workout: null,
      clarificationQuestion: null,
    });

    const res = await postWebhook(app, makeTextUpdate({ update_id: 5011 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      data: { status: "ignored_non_workout" },
    });

    expect(sendMessage).toHaveBeenCalledWith(
      9001,
      expect.stringContaining("doesn't look like a workout"),
      10,
    );
    const workouts = await workoutsRepository(env.DB).list({ limit: 10, offset: 0 });
    expect(workouts.total).toBe(0);
  });

  it("treats duplicate telegram_update_id as a no-op success without re-replying", async () => {
    const { app, sendMessage, extract } = createFakeTelegram();

    const first = await postWebhook(app, makeTextUpdate());
    expect(first.status).toBe(200);

    const second = await postWebhook(app, makeTextUpdate());
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ data: { status: "duplicate" } });

    expect(extract).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it("replies with a clear message for unsupported non-text messages", async () => {
    const { app, sendMessage, extract } = createFakeTelegram();

    const res = await postWebhook(
      app,
      makeTextUpdate({
        update_id: 6001,
        message: {
          message_id: 22,
          from: { id: ALLOWED_USER_ID },
          chat: { id: 9001, type: "private" },
          photo: [{ file_id: "abc" }],
        },
      }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { status: "unsupported" } });
    expect(extract).not.toHaveBeenCalled();
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(
      9001,
      "Unsupported message type. Please send a text message.",
      22,
    );

    const stored = await inboxRepository(env.DB).getByUpdateId(6001);
    expect(stored?.status).toBe("processed");
  });

  it("ignores non-message updates from the allowed user", async () => {
    const { app, sendMessage } = createFakeTelegram();

    const res = await postWebhook(app, {
      update_id: 6002,
      edited_message: { from: { id: ALLOWED_USER_ID } },
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { status: "ignored" } });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("does not reply when persistence fails", async () => {
    const { app, sendMessage } = createFakeTelegram();
    const failingDb = {
      prepare: () => ({
        bind: () => ({
          run: async () => {
            throw new Error("D1 unavailable");
          },
        }),
      }),
    } as unknown as D1Database;

    const res = await postWebhook(app, makeTextUpdate(), SECRET, {
      ...env,
      DB: failingDb,
    });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: { code: "internal_error", message: "Internal server error." },
    });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("marks the inbox record as failed if extraction or sending the reply throws", async () => {
    const { app, sendMessage } = createFakeTelegram(async () => {
      throw new Error("OpenRouter timeout");
    });

    const res = await postWebhook(app, makeTextUpdate({ update_id: 7001 }));
    expect(res.status).toBe(500);
    expect(sendMessage).not.toHaveBeenCalled();

    const stored = await inboxRepository(env.DB).getByUpdateId(7001);
    expect(stored?.status).toBe("failed");
  });

  it("appends exercises to the last workout without merging distinct creates on the same date", async () => {
    const queue: WorkoutExtractionResult[] = [
      defaultExtraction,
      {
        status: "extracted",
        action: "append",
        confidence: 0.9,
        workout: {
          workoutDate: null,
          workoutType: null,
          notes: null,
          exercises: [
            {
              name: "Lateral Raise",
              muscleGroup: "shoulders",
              equipment: "dumbbell",
              sets: [{ reps: 12, weight: 10, weightUnit: "kg", notes: null }],
            },
          ],
        },
        clarificationQuestion: null,
      },
      defaultExtraction,
    ];
    const { app, sendMessage } = createFakeTelegram(async () => queue.shift()!);

    const first = await postWebhook(app, makeTextUpdate({ update_id: 8001 }));
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as { data: { workoutId: string } };

    const appended = await postWebhook(
      app,
      makeTextUpdate({
        update_id: 8002,
        message: {
          message_id: 11,
          from: { id: ALLOWED_USER_ID },
          chat: { id: 9001, type: "private" },
          date: 1700000000,
          text: "also 12x10kg lateral raises",
        },
      }),
    );
    expect(appended.status).toBe(200);
    expect(await appended.json()).toEqual({
      data: { status: "updated", workoutId: firstBody.data.workoutId },
    });
    expect(sendMessage).toHaveBeenLastCalledWith(
      9001,
      expect.stringContaining("Updated push workout"),
      11,
    );

    const secondWorkout = await postWebhook(
      app,
      makeTextUpdate({
        update_id: 8003,
        message: {
          message_id: 12,
          from: { id: ALLOWED_USER_ID },
          chat: { id: 9001, type: "private" },
          date: 1700000000,
          text: "second session same day",
        },
      }),
    );
    expect(secondWorkout.status).toBe(200);

    const list = await workoutsRepository(env.DB).list({ limit: 10, offset: 0 });
    expect(list.total).toBe(2);
    const updatedFirst = await workoutsRepository(env.DB).getById(
      firstBody.data.workoutId,
    );
    expect(updatedFirst?.exercises).toHaveLength(2);
  });

  it("updates and deletes the specific workout targeted by a reply", async () => {
    let nextBotMsgId = 100;
    const sendMessage = vi.fn<TelegramClient["sendMessage"]>(async () => ({
      messageId: ++nextBotMsgId,
    }));
    const queue: WorkoutExtractionResult[] = [
      defaultExtraction,
      {
        ...defaultExtraction,
        workout: { ...defaultExtraction.workout!, workoutType: "legs" },
      },
      {
        status: "extracted",
        action: "update",
        confidence: 0.95,
        workout: {
          workoutDate: null,
          workoutType: "chest",
          notes: "corrected",
          exercises: [
            {
              name: "Bench Press",
              muscleGroup: "chest",
              equipment: "barbell",
              sets: [{ reps: 10, weight: 45, weightUnit: "kg", notes: null }],
            },
          ],
        },
        clarificationQuestion: null,
      },
      {
        status: "extracted",
        action: "delete",
        confidence: 0.98,
        workout: null,
        clarificationQuestion: null,
      },
    ];
    const extract = vi.fn<WorkoutExtractor["extract"]>(async () => queue.shift()!);
    const app = createApp({
      createTelegramClient: () => ({ sendMessage }),
      createWorkoutExtractor: () => ({ extract }),
    });

    const w1Res = await postWebhook(app, makeTextUpdate({ update_id: 8101 }));
    const w1Id = ((await w1Res.json()) as { data: { workoutId: string } }).data
      .workoutId;
    // botMsgId for w1 was 101

    const w2Res = await postWebhook(
      app,
      makeTextUpdate({
        update_id: 8102,
        message: {
          message_id: 20,
          from: { id: ALLOWED_USER_ID },
          chat: { id: 9001, type: "private" },
          date: 1700000000,
          text: "legs day",
        },
      }),
    );
    const w2Id = ((await w2Res.json()) as { data: { workoutId: string } }).data
      .workoutId;

    // Reply to w1's confirmation (bot message 101) to update w1, not w2.
    const updateRes = await postWebhook(
      app,
      makeTextUpdate({
        update_id: 8103,
        message: {
          message_id: 21,
          from: { id: ALLOWED_USER_ID },
          chat: { id: 9001, type: "private" },
          date: 1700000000,
          text: "actually bench was 45kg",
          reply_to_message: { message_id: 101 },
        },
      }),
    );
    expect(await updateRes.json()).toEqual({
      data: { status: "updated", workoutId: w1Id },
    });
    const w1After = await workoutsRepository(env.DB).getById(w1Id);
    expect(w1After?.workoutType).toBe("chest");
    expect(w1After?.exercises[0]?.sets[0]?.weight).toBe(45);

    // Reply to w1's original message (message 10) to delete w1, leaving w2 intact.
    const delRes = await postWebhook(
      app,
      makeTextUpdate({
        update_id: 8104,
        message: {
          message_id: 22,
          from: { id: ALLOWED_USER_ID },
          chat: { id: 9001, type: "private" },
          date: 1700000000,
          text: "delete that",
          reply_to_message: { message_id: 10 },
        },
      }),
    );
    expect(await delRes.json()).toEqual({
      data: { status: "deleted", workoutId: w1Id },
    });
    expect(await workoutsRepository(env.DB).getById(w1Id)).toBeNull();
    expect(await workoutsRepository(env.DB).getById(w2Id)).not.toBeNull();
  });

  it("combines pending clarification context with the user's follow-up reply", async () => {
    const queue: WorkoutExtractionResult[] = [
      {
        status: "needs_clarification",
        confidence: 0.4,
        workout: null,
        clarificationQuestion: "How many reps did you do?",
      },
      defaultExtraction,
    ];
    const { app, extract } = createFakeTelegram(async () => queue.shift()!);

    const first = await postWebhook(
      app,
      makeTextUpdate({
        update_id: 8201,
        message: {
          message_id: 30,
          from: { id: ALLOWED_USER_ID },
          chat: { id: 9001, type: "private" },
          date: 1700000000,
          text: "bench 40kg",
        },
      }),
    );
    expect(await first.json()).toEqual({
      data: { status: "clarification_needed" },
    });

    const followup = await postWebhook(
      app,
      makeTextUpdate({
        update_id: 8202,
        message: {
          message_id: 31,
          from: { id: ALLOWED_USER_ID },
          chat: { id: 9001, type: "private" },
          date: 1700000000,
          text: "2 sets of 10",
        },
      }),
    );
    expect(followup.status).toBe(200);
    const body = (await followup.json()) as {
      data: { status: string; workoutId: string };
    };
    expect(body.data.status).toBe("saved");

    expect(extract).toHaveBeenNthCalledWith(2, {
      messageText: "Original message: bench 40kg\nUser clarification: 2 sets of 10",
      messageDate: "2023-11-14",
      targetWorkout: null,
    });
  });

  it("answers historical workout queries using deterministic SQL data", async () => {
    await workoutsRepository(env.DB).create({
      workoutDate: "2023-11-14",
      workoutType: "push",
      exercises: [
        {
          name: "Bench Press",
          sets: [
            { reps: 10, weight: 40, weightUnit: "kg" },
            { reps: 8, weight: 50, weightUnit: "kg" },
          ],
        },
      ],
    });

    const { app, sendMessage } = createFakeTelegram({
      status: "extracted",
      action: "query",
      confidence: 0.96,
      workout: null,
      query: {
        type: "heaviest_lift",
        exerciseName: "Bench Press",
        workoutType: null,
        fromDate: null,
        toDate: null,
      },
      clarificationQuestion: null,
    });

    const res = await postWebhook(
      app,
      makeTextUpdate({
        update_id: 8301,
        message: {
          message_id: 40,
          from: { id: ALLOWED_USER_ID },
          chat: { id: 9001, type: "private" },
          date: 1700000000,
          text: "what is my heaviest bench press?",
        },
      }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      data: { status: "answered", queryType: "heaviest_lift" },
    });
    expect(sendMessage).toHaveBeenCalledWith(
      9001,
      expect.stringContaining("50 kg for 8 reps"),
      40,
    );
  });
});

describe("createTelegramClient", () => {
  it("posts sendMessage payloads to Telegram Bot API", async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const client = createTelegramClient("bot-secret-token", fetchMock);

    await client.sendMessage(9001, "Saved!", 10);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://api.telegram.org/botbot-secret-token/sendMessage");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual({
      chat_id: 9001,
      text: "Saved!",
      reply_to_message_id: 10,
    });
  });

  it("throws without leaking the bot token on HTTP or API errors", async () => {
    const token = "super-secret-bot-token";
    const client = createTelegramClient(token, async () => {
      return new Response("Forbidden", { status: 403 });
    });

    await expect(client.sendMessage(1, "hi")).rejects.toThrow("HTTP 403");
    await expect(client.sendMessage(1, "hi")).rejects.not.toThrow(token);
  });
});
