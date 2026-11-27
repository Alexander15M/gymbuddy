import { Hono } from "hono";
import { inboxRepository } from "../../db/inbox";
import { telegramSessionsRepository } from "../../db/sessions";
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
const NO_TARGET_WORKOUT_REPLY =
  "I couldn't find which workout you mean. Reply to a saved workout message and try again.";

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
  const base =
    set.weight !== null
      ? `${reps}x${set.weight}${set.weightUnit ? ` ${set.weightUnit}` : ""}`
      : `${reps} reps`;
  return set.notes ? `${base} (${set.notes})` : base;
}

function formatWorkoutReply(verb: "Saved" | "Updated", workout: Workout): string {
  const header = `${verb} ${workout.workoutType} workout (${workout.workoutDate}):`;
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
      chatId: message.chat.id,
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
        const sent = await client.sendMessage(
          message.chat.id,
          UNSUPPORTED_MESSAGE_REPLY,
          message.message_id,
        );
        await inbox.markProcessed(created.record.id, {
          botMessageId: sent?.messageId ?? null,
        });
        return ok(c, { status: "unsupported" });
      }

      const workouts = workoutsRepository(c.env.DB);
      const sessions = telegramSessionsRepository(c.env.DB);
      const session = await sessions.get(message.chat.id);

      const repliedWorkoutId = message.reply_to_message
        ? await inbox.findWorkoutIdByMessage(
            message.chat.id,
            message.reply_to_message.message_id,
          )
        : null;

      const targetWorkoutId =
        repliedWorkoutId ??
        (session?.pendingClarificationText
          ? session.pendingTargetWorkoutId
          : null) ??
        session?.lastWorkoutId ??
        null;

      const targetWorkout = targetWorkoutId
        ? await workouts.getById(targetWorkoutId)
        : null;

      const messageDate = (
        message.date !== undefined ? new Date(message.date * 1000) : new Date()
      )
        .toISOString()
        .slice(0, 10);

      const effectiveText = session?.pendingClarificationText
        ? `Original message: ${session.pendingClarificationText}\nUser clarification: ${text}`
        : text;
      const effectiveDate = session?.pendingClarificationDate ?? messageDate;

      const extraction = await extractorFactory(c.env).extract({
        messageText: effectiveText,
        messageDate: effectiveDate,
        targetWorkout,
      });

      const action = extraction.action ?? "create";

      if (extraction.status === "not_a_workout") {
        if (session?.pendingClarificationText) {
          await sessions.clearPendingClarification(message.chat.id);
        }
        stage = "telegram_reply";
        const sent = await client.sendMessage(
          message.chat.id,
          NON_WORKOUT_REPLY,
          message.message_id,
        );
        await inbox.markProcessed(created.record.id, {
          botMessageId: sent?.messageId ?? null,
        });
        return ok(c, { status: "ignored_non_workout" });
      }

      if (
        extraction.status === "needs_clarification" ||
        extraction.confidence < MIN_EXTRACTION_CONFIDENCE
      ) {
        await sessions.setPendingClarification(message.chat.id, {
          text: effectiveText,
          messageDate: effectiveDate,
          targetWorkoutId: targetWorkout?.id ?? null,
        });
        const question =
          extraction.clarificationQuestion ?? DEFAULT_CLARIFICATION_REPLY;
        stage = "telegram_reply";
        const sent = await client.sendMessage(
          message.chat.id,
          question,
          message.message_id,
        );
        await inbox.markProcessed(created.record.id, {
          botMessageId: sent?.messageId ?? null,
        });
        return ok(c, { status: "clarification_needed" });
      }

      if (action === "delete") {
        if (!targetWorkout) {
          if (session?.pendingClarificationText) {
            await sessions.clearPendingClarification(message.chat.id);
          }
          stage = "telegram_reply";
          const sent = await client.sendMessage(
            message.chat.id,
            NO_TARGET_WORKOUT_REPLY,
            message.message_id,
          );
          await inbox.markProcessed(created.record.id, {
            botMessageId: sent?.messageId ?? null,
          });
          return ok(c, { status: "clarification_needed" });
        }

        stage = "persistence";
        await workouts.deleteById(targetWorkout.id);
        if (session?.lastWorkoutId === targetWorkout.id) {
          await sessions.setLastWorkout(message.chat.id, null);
        } else {
          await sessions.clearPendingClarification(message.chat.id);
        }

        stage = "telegram_reply";
        const sent = await client.sendMessage(
          message.chat.id,
          `Deleted ${targetWorkout.workoutType} workout (${targetWorkout.workoutDate}).`,
          message.message_id,
        );
        await inbox.markProcessed(created.record.id, {
          botMessageId: sent?.messageId ?? null,
        });
        return ok(c, { status: "deleted", workoutId: targetWorkout.id });
      }

      if (action === "append") {
        if (!targetWorkout) {
          stage = "telegram_reply";
          const sent = await client.sendMessage(
            message.chat.id,
            NO_TARGET_WORKOUT_REPLY,
            message.message_id,
          );
          await inbox.markProcessed(created.record.id, {
            botMessageId: sent?.messageId ?? null,
          });
          return ok(c, { status: "clarification_needed" });
        }

        if (!extraction.workout || extraction.workout.exercises.length === 0) {
          await sessions.setPendingClarification(message.chat.id, {
            text: effectiveText,
            messageDate: effectiveDate,
            targetWorkoutId: targetWorkout.id,
          });
          stage = "telegram_reply";
          const sent = await client.sendMessage(
            message.chat.id,
            extraction.clarificationQuestion ?? DEFAULT_CLARIFICATION_REPLY,
            message.message_id,
          );
          await inbox.markProcessed(created.record.id, {
            botMessageId: sent?.messageId ?? null,
          });
          return ok(c, { status: "clarification_needed" });
        }

        stage = "persistence";
        const updated = await workouts.appendExercises(
          targetWorkout.id,
          extraction.workout.exercises,
        );
        if (!updated) throw new Error("workout disappeared during append");
        await sessions.setLastWorkout(message.chat.id, updated.id);

        stage = "telegram_reply";
        const sent = await client.sendMessage(
          message.chat.id,
          formatWorkoutReply("Updated", updated),
          message.message_id,
        );
        await inbox.markProcessed(created.record.id, {
          botMessageId: sent?.messageId ?? null,
          workoutId: updated.id,
        });
        return ok(c, { status: "updated", workoutId: updated.id });
      }

      if (action === "update") {
        if (!targetWorkout) {
          stage = "telegram_reply";
          const sent = await client.sendMessage(
            message.chat.id,
            NO_TARGET_WORKOUT_REPLY,
            message.message_id,
          );
          await inbox.markProcessed(created.record.id, {
            botMessageId: sent?.messageId ?? null,
          });
          return ok(c, { status: "clarification_needed" });
        }

        if (!extraction.workout) {
          await sessions.setPendingClarification(message.chat.id, {
            text: effectiveText,
            messageDate: effectiveDate,
            targetWorkoutId: targetWorkout.id,
          });
          stage = "telegram_reply";
          const sent = await client.sendMessage(
            message.chat.id,
            extraction.clarificationQuestion ?? DEFAULT_CLARIFICATION_REPLY,
            message.message_id,
          );
          await inbox.markProcessed(created.record.id, {
            botMessageId: sent?.messageId ?? null,
          });
          return ok(c, { status: "clarification_needed" });
        }

        stage = "persistence";
        const updated = await workouts.replaceById(targetWorkout.id, {
          ...(extraction.workout.workoutDate !== null
            ? { workoutDate: extraction.workout.workoutDate }
            : {}),
          ...(extraction.workout.workoutType !== null
            ? { workoutType: extraction.workout.workoutType }
            : {}),
          notes: extraction.workout.notes,
          exercises: extraction.workout.exercises,
        });
        if (!updated) throw new Error("workout disappeared during update");
        await sessions.setLastWorkout(message.chat.id, updated.id);

        stage = "telegram_reply";
        const sent = await client.sendMessage(
          message.chat.id,
          formatWorkoutReply("Updated", updated),
          message.message_id,
        );
        await inbox.markProcessed(created.record.id, {
          botMessageId: sent?.messageId ?? null,
          workoutId: updated.id,
        });
        return ok(c, { status: "updated", workoutId: updated.id });
      }

      if (!extraction.workout || extraction.workout.exercises.length === 0) {
        await sessions.setPendingClarification(message.chat.id, {
          text: effectiveText,
          messageDate: effectiveDate,
          targetWorkoutId: null,
        });
        stage = "telegram_reply";
        const sent = await client.sendMessage(
          message.chat.id,
          extraction.clarificationQuestion ?? DEFAULT_CLARIFICATION_REPLY,
          message.message_id,
        );
        await inbox.markProcessed(created.record.id, {
          botMessageId: sent?.messageId ?? null,
        });
        return ok(c, { status: "clarification_needed" });
      }

      stage = "persistence";
      const saved = await workouts.create({
        workoutDate: extraction.workout.workoutDate ?? effectiveDate,
        workoutType: extraction.workout.workoutType ?? "general",
        notes: extraction.workout.notes,
        source: "telegram",
        exercises: extraction.workout.exercises,
      });
      await sessions.setLastWorkout(message.chat.id, saved.id);

      stage = "telegram_reply";
      const sent = await client.sendMessage(
        message.chat.id,
        formatWorkoutReply("Saved", saved),
        message.message_id,
      );
      await inbox.markProcessed(created.record.id, {
        botMessageId: sent?.messageId ?? null,
        workoutId: saved.id,
      });
      return ok(c, { status: "saved", workoutId: saved.id });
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
