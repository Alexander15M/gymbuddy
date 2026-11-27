import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { inboxRepository } from "../src/db/inbox";
import { createApp } from "../src/index";
import { createTelegramClient, type TelegramClient } from "../src/telegram/client";

const BASE = "http://example.com";
const SECRET = "test-telegram-secret";
const ALLOWED_USER_ID = 1001;

function makeTextUpdate(overrides: Record<string, unknown> = {}) {
  return {
    update_id: 5001,
    message: {
      message_id: 10,
      from: { id: ALLOWED_USER_ID, first_name: "Alex" },
      chat: { id: 9001, type: "private" },
      date: 1700000000,
      text: "Bench press 3x10 40kg",
    },
    ...overrides,
  };
}

function createFakeTelegram() {
  const sendMessage = vi.fn<TelegramClient["sendMessage"]>(async () => {});
  const app = createApp({
    createTelegramClient: () => ({ sendMessage }),
  });
  return { app, sendMessage };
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
  it("fails closed with 500 when Telegram secrets are missing or invalid", async () => {
    const { app, sendMessage } = createFakeTelegram();

    for (const override of [
      { ...env, TELEGRAM_WEBHOOK_SECRET: "" },
      { ...env, TELEGRAM_BOT_TOKEN: "" },
      { ...env, TELEGRAM_ALLOWED_USER_ID: "not-a-number" },
      { ...env, TELEGRAM_ALLOWED_USER_ID: "0" },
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

  it("persists a valid text message, replies after persistence, and marks processed", async () => {
    const { app, sendMessage } = createFakeTelegram();

    const res = await postWebhook(app, makeTextUpdate());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { status: "accepted" } });

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(
      9001,
      expect.stringContaining("received"),
      10,
    );

    const stored = await inboxRepository(env.DB).getByUpdateId(5001);
    expect(stored).not.toBeNull();
    expect(stored?.status).toBe("processed");
    expect(stored?.messageId).toBe(10);
  });

  it("treats duplicate telegram_update_id as a no-op success without re-replying", async () => {
    const { app, sendMessage } = createFakeTelegram();

    const first = await postWebhook(app, makeTextUpdate());
    expect(first.status).toBe(200);

    const second = await postWebhook(app, makeTextUpdate());
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ data: { status: "duplicate" } });

    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it("replies with a clear message for unsupported non-text messages", async () => {
    const { app, sendMessage } = createFakeTelegram();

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

  it("marks the inbox record as failed if sending the reply throws", async () => {
    const sendMessage = vi.fn<TelegramClient["sendMessage"]>(async () => {
      throw new Error("Telegram timeout");
    });
    const app = createApp({
      createTelegramClient: () => ({ sendMessage }),
    });

    const res = await postWebhook(app, makeTextUpdate({ update_id: 7001 }));
    expect(res.status).toBe(500);

    const stored = await inboxRepository(env.DB).getByUpdateId(7001);
    expect(stored?.status).toBe("failed");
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
