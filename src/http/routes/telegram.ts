import { Hono } from "hono";
import { inboxRepository } from "../../db/inbox";
import {
  createTelegramClient,
  type TelegramClient,
} from "../../telegram/client";
import { fail, ok } from "../response";
import { telegramUpdateSchema, type TelegramUpdateBody } from "../schemas";
import { safeEqual } from "../security";
import { readJson } from "../validation";

export type TelegramClientFactory = (botToken: string) => TelegramClient;

const UNSUPPORTED_MESSAGE_REPLY =
  "Unsupported message type. Please send a text message.";
const ACCEPTED_TEXT_REPLY =
  "Message received. Workout extraction is not enabled yet.";

function parseAllowedUserId(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function extractSenderId(update: TelegramUpdateBody): number | undefined {
  return (
    update.message?.from?.id ??
    update.edited_message?.from?.id ??
    update.channel_post?.from?.id ??
    update.edited_channel_post?.from?.id ??
    update.callback_query?.from?.id ??
    update.my_chat_member?.from?.id ??
    update.chat_member?.from?.id
  );
}

export function createTelegramRoutes(
  clientFactory: TelegramClientFactory = createTelegramClient,
) {
  const telegram = new Hono<{ Bindings: Env }>();

  telegram.post("/webhook", async (c) => {
    const expectedSecret = c.env.TELEGRAM_WEBHOOK_SECRET;
    const botToken = c.env.TELEGRAM_BOT_TOKEN;
    const allowedUserId = parseAllowedUserId(c.env.TELEGRAM_ALLOWED_USER_ID);

    if (!expectedSecret || !botToken || allowedUserId === null) {
      return fail(
        c,
        500,
        "server_misconfigured",
        "Telegram webhook is not configured.",
      );
    }

    const providedSecret = c.req.header("X-Telegram-Bot-Api-Secret-Token");
    if (!providedSecret || !(await safeEqual(providedSecret, expectedSecret))) {
      return fail(c, 401, "unauthorized", "Missing or invalid webhook secret.");
    }

    const body = await readJson(c, telegramUpdateSchema);
    if (!body.ok) return body.response;

    const update = body.data;
    const senderId = extractSenderId(update);
    if (senderId === undefined || senderId !== allowedUserId) {
      return fail(c, 403, "forbidden", "Sender is not allowed.");
    }

    if (!update.message) {
      return ok(c, { status: "ignored" });
    }

    const message = update.message;
    const inbox = inboxRepository(c.env.DB);
    const created = await inbox.tryCreate({
      telegramUpdateId: update.update_id,
      messageId: message.message_id,
    });

    if (!created.inserted) {
      return ok(c, { status: "duplicate" });
    }

    const text = message.text?.trim();
    const replyText = text ? ACCEPTED_TEXT_REPLY : UNSUPPORTED_MESSAGE_REPLY;
    const status = text ? "accepted" : "unsupported";

    const client = clientFactory(botToken);
    try {
      await client.sendMessage(message.chat.id, replyText, message.message_id);
      await inbox.markProcessed(created.record.id);
    } catch (err) {
      await inbox.markFailed(created.record.id).catch(() => {});
      throw err;
    }

    return ok(c, { status });
  });

  return telegram;
}
