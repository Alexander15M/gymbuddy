import { Hono } from "hono";
import { inboxRepository } from "../../db/inbox";
import { workoutsRepository } from "../../db/workouts";
import type { WorkoutExtractor } from "../../domain/extraction";
import type { Workout, WorkoutSet } from "../../domain/workout";
import { createOpenRouterExtractor } from "../../llm/openrouter";
import { MIN_EXTRACTION_CONFIDENCE } from "../../llm/validate";
import {
  createTelegramClient,
  type TelegramClient,
} from "../../telegram/client";
import { fail, ok } from "../response";
import { telegramUpdateSchema, type TelegramUpdateBody } from "../schemas";
import { safeEqual } from "../security";
import { readJson } from "../validation";

export type TelegramClientFactory = (botToken: string) => TelegramClient;
export type WorkoutExtractorFactory = (env: Env) => WorkoutExtractor;

const UNSUPPORTED_MESSAGE_REPLY =
  "Unsupported message type. Please send a text message.";
const DEFAULT_CLARIFICATION_REPLY =
  "I couldn't clearly parse that workout. Please include exercise names, sets, and reps.";
const NON_WORKOUT_REPLY =
  "That doesn't look like a workout log. Send your exercises, sets, and reps when you're ready to log a session.";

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

function formatSet(set: WorkoutSet): string {
  const reps = set.reps !== null ? `${set.reps}` : "?";
  if (set.weight !== null) {
    const unit = set.weightUnit ? ` ${set.weightUnit}` : "";
    return `${reps}x${set.weight}${unit}`;
  }
  return `${reps} reps`;
}

function formatSavedWorkoutReply(workout: Workout): string {
  const header = `Saved ${workout.workoutType} workout (${workout.workoutDate}):`;
  const lines = workout.exercises.map((exercise) => {
    const sets =
      exercise.sets.length > 0
        ? exercise.sets.map(formatSet).join(", ")
        : "no sets";
    return `- ${exercise.canonicalName}: ${sets}`;
  });
  return [header, ...lines].join("\n");
}

function defaultExtractorFactory(env: Env): WorkoutExtractor {
  return createOpenRouterExtractor({
    apiKey: env.OPENROUTER_API_KEY,
    ...(env.LLM_MODEL ? { model: env.LLM_MODEL } : {}),
  });
}

export function createTelegramRoutes(
  clientFactory: TelegramClientFactory = createTelegramClient,
  extractorFactory: WorkoutExtractorFactory = defaultExtractorFactory,
) {
  const telegram = new Hono<{ Bindings: Env }>();

  telegram.post("/webhook", async (c) => {
    const expectedSecret = c.env.TELEGRAM_WEBHOOK_SECRET;
    const botToken = c.env.TELEGRAM_BOT_TOKEN;
    const allowedUserId = parseAllowedUserId(c.env.TELEGRAM_ALLOWED_USER_ID);
    const openRouterKey = c.env.OPENROUTER_API_KEY;

    if (
      !expectedSecret ||
      !botToken ||
      allowedUserId === null ||
      !openRouterKey
    ) {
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

    const client = clientFactory(botToken);
    const text = message.text?.trim();
    let stage: "extraction" | "persistence" | "telegram_reply" = "extraction";

    try {
      if (!text) {
        stage = "telegram_reply";
        await client.sendMessage(
          message.chat.id,
          UNSUPPORTED_MESSAGE_REPLY,
          message.message_id,
        );
        await inbox.markProcessed(created.record.id);
        return ok(c, { status: "unsupported" });
      }

      const messageDate = (
        message.date !== undefined ? new Date(message.date * 1000) : new Date()
      )
        .toISOString()
        .slice(0, 10);

      const extraction = await extractorFactory(c.env).extract({
        messageText: text,
        messageDate,
      });

      if (
        extraction.status === "extracted" &&
        extraction.confidence >= MIN_EXTRACTION_CONFIDENCE &&
        extraction.workout !== null &&
        extraction.workout.exercises.length > 0
      ) {
        stage = "persistence";
        const saved = await workoutsRepository(c.env.DB).create({
          workoutDate: extraction.workout.workoutDate ?? messageDate,
          workoutType: extraction.workout.workoutType ?? "general",
          notes: extraction.workout.notes,
          source: "telegram",
          exercises: extraction.workout.exercises,
        });

        stage = "telegram_reply";
        await client.sendMessage(
          message.chat.id,
          formatSavedWorkoutReply(saved),
          message.message_id,
        );
        await inbox.markProcessed(created.record.id);
        return ok(c, { status: "saved", workoutId: saved.id });
      }

      stage = "telegram_reply";
      if (extraction.status === "not_a_workout") {
        await client.sendMessage(
          message.chat.id,
          NON_WORKOUT_REPLY,
          message.message_id,
        );
        await inbox.markProcessed(created.record.id);
        return ok(c, { status: "ignored_non_workout" });
      }

      const question =
        extraction.clarificationQuestion ?? DEFAULT_CLARIFICATION_REPLY;
      await client.sendMessage(message.chat.id, question, message.message_id);
      await inbox.markProcessed(created.record.id);
      return ok(c, { status: "clarification_needed" });
    } catch (err) {
      const name = err instanceof Error ? err.name : "UnknownError";
      const detail =
        err instanceof Error &&
        /^(OpenRouter request failed|OpenRouter returned|Telegram sendMessage)/.test(
          err.message,
        )
          ? err.message
          : undefined;
      console.error(
        JSON.stringify({
          level: "error",
          event: "telegram_webhook_failed",
          stage,
          name,
          ...(detail ? { detail } : {}),
        }),
      );
      await inbox.markFailed(created.record.id).catch(() => {});
      throw err;
    }
  });

  return telegram;
}
