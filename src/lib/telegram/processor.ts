import { neonAnalyticsRepository } from "../../db/neon/analytics";
import type { NeonDatabase } from "../../db/neon/client";
import { neonInboxRepository } from "../../db/neon/inbox";
import { neonSessionsRepository } from "../../db/neon/sessions";
import { neonUsersRepository } from "../../db/neon/users";
import { neonWorkoutsRepository } from "../../db/neon/workouts";
import type { AnalyticsQueryResult } from "../../domain/analytics";
import type { WorkoutExtractor } from "../../domain/extraction";
import type { Workout, WorkoutSet } from "../../domain/workout";
import type { TelegramUpdateBody } from "../../http/schemas";
import { createOpenRouterExtractor } from "../../llm/openrouter";
import { MIN_EXTRACTION_CONFIDENCE } from "../../llm/validate";
import {
  createTelegramClient,
  type TelegramClient,
} from "../../telegram/client";

const UNSUPPORTED_MESSAGE_REPLY =
  "Unsupported message type. Please send a text message.";
const DEFAULT_CLARIFICATION_REPLY =
  "I couldn't clearly parse that workout. Please include exercise names, sets, and reps.";
const NON_WORKOUT_REPLY =
  "That doesn't look like a workout log. Send your exercises, sets, and reps when you're ready to log a session.";
const NO_TARGET_WORKOUT_REPLY =
  "I couldn't find which workout you mean. Reply to a saved workout message and try again.";
const ACCESS_REQUIRED_REPLY =
  "Your Telegram account is not linked to an approved Gym Agent account yet. Sign in on the webapp and link your account to start logging.";

export interface TelegramProcessorDeps {
  db: NeonDatabase;
  botToken: string;
  openRouterApiKey: string;
  llmModel?: string;
  client?: TelegramClient;
  extractor?: WorkoutExtractor;
}

export type TelegramWebhookResult =
  | { status: "ignored" | "duplicate" | "linked" | "link_failed" | "access_denied" }
  | { status: "unsupported_message" | "ignored_non_workout" | "clarification_needed" }
  | { status: "saved" | "updated" | "deleted"; workoutId: string }
  | { status: "answered"; queryType: string };

function formatSet(set: WorkoutSet): string {
  const reps = set.reps !== null ? `${set.reps}` : "?";
  const base =
    set.weight !== null
      ? `${reps}x${set.weight}${set.weightUnit ? ` ${set.weightUnit}` : ""}`
      : `${reps} reps`;
  return set.notes ? `${base} (${set.notes})` : base;
}

function formatWorkoutReply(
  verb: "Saved" | "Updated",
  workout: Workout,
): string {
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

function formatQueryFallback(result: AnalyticsQueryResult): string {
  switch (result.type) {
    case "workouts_by_date": {
      if (result.workouts.length === 0) {
        return result.fromDate === result.toDate
          ? `No workouts logged on ${result.fromDate}.`
          : `No workouts logged from ${result.fromDate} to ${result.toDate}.`;
      }
      return result.workouts
        .map((w) => {
          const lines = w.exercises.map(
            (e) =>
              `- ${e.canonicalName}: ${e.sets.length > 0 ? e.sets.map(formatSet).join(", ") : "no sets"}`,
          );
          return [`${w.workoutType} (${w.workoutDate}):`, ...lines].join("\n");
        })
        .join("\n\n");
    }

    case "last_session": {
      if (result.exerciseSession) {
        const s = result.exerciseSession;
        const sets = s.sets.map(formatSet).join(", ") || "no sets";
        return `Last ${s.canonicalName} (${s.workoutDate}): ${sets}`;
      }
      if (!result.workout) return "No previous workouts found.";
      const lines = result.workout.exercises.map(
        (e) =>
          `- ${e.canonicalName}: ${e.sets.length > 0 ? e.sets.map(formatSet).join(", ") : "no sets"}`,
      );
      return [
        `Last ${result.workout.workoutType} workout (${result.workout.workoutDate}):`,
        ...lines,
      ].join("\n");
    }

    case "heaviest_lift": {
      const top = result.records[0];
      if (!top) {
        return result.exerciseName
          ? `No weighted sets found for ${result.exerciseName}.`
          : "No weighted sets found yet.";
      }
      const unit = top.weightUnit ? ` ${top.weightUnit}` : "";
      const reps = top.reps !== null ? ` for ${top.reps} reps` : "";
      return `Heaviest ${top.canonicalName}: ${top.weight}${unit}${reps} (${top.workoutDate}).`;
    }

    case "weekly_sets": {
      const s = result.summary;
      if (s.totalSets === 0) {
        return `No sets logged from ${s.fromDate} to ${s.toDate}.`;
      }
      const lines = s.byExercise.map(
        (e) => `- ${e.canonicalName}: ${e.sets} sets (${e.totalReps} reps)`,
      );
      return [
        `Weekly sets (${s.fromDate} to ${s.toDate}): ${s.totalSets} sets across ${s.workoutCount} workout(s)`,
        ...lines,
      ].join("\n");
    }
  }
}

/** Parse `/start <token>` or `/link <code>` commands. */
export function parseTelegramLinkCommand(text: string): string | null {
  const trimmed = text.trim();
  const startMatch = /^\/start(?:@[A-Za-z0-9_]+)?\s+([A-Za-z0-9_-]+)$/i.exec(
    trimmed,
  );
  if (startMatch?.[1]) return startMatch[1];

  const linkMatch = /^\/link(?:@[A-Za-z0-9_]+)?\s+([A-Za-z0-9_-]+)$/i.exec(
    trimmed,
  );
  if (linkMatch?.[1]) return linkMatch[1];

  return null;
}

export async function processTelegramUpdate(
  update: TelegramUpdateBody,
  deps: TelegramProcessorDeps,
): Promise<TelegramWebhookResult> {
  const message = update.message;
  if (!message || !message.from) {
    return { status: "ignored" };
  }

  const client = deps.client ?? createTelegramClient(deps.botToken);
  const users = neonUsersRepository(deps.db);
  const inbox = neonInboxRepository(deps.db);
  const sessions = neonSessionsRepository(deps.db);
  const workouts = neonWorkoutsRepository(deps.db);
  const analytics = neonAnalyticsRepository(deps.db);

  const text = message.text?.trim();
  const senderId = message.from.id;
  const chatId = message.chat.id;

  // Handle /start <token> or /link <code> before requiring an existing linked account.
  if (text) {
    const linkPayload = parseTelegramLinkCommand(text);
    if (linkPayload) {
      const res = await users.consumeTelegramLink({
        tokenOrCode: linkPayload,
        telegramUserId: senderId,
        telegramChatId: chatId,
        telegramUsername: message.from.username ?? null,
      });

      if (!res.ok) {
        const reply =
          res.reason === "not_approved"
            ? "Your account is still pending approval on the webapp."
            : "That link token or code is invalid or expired. Generate a fresh link from the webapp.";
        await client.sendMessage(chatId, reply, message.message_id);
        return { status: "link_failed" };
      }

      await client.sendMessage(
        chatId,
        "Account linked! You can now send workouts here (e.g. 'Push: bench 4x8 80kg').",
        message.message_id,
      );
      return { status: "linked" };
    }

    if (/^\/start(?:@[A-Za-z0-9_]+)?$/i.test(text)) {
      await client.sendMessage(
        chatId,
        "Welcome to Gym Agent! Use the deep link or /link <code> from your approved webapp account to get started.",
        message.message_id,
      );
      return { status: "ignored" };
    }
  }

  const appUser = await users.getByTelegramUserId(senderId);
  if (!appUser || appUser.accessStatus !== "approved") {
    await client.sendMessage(chatId, ACCESS_REQUIRED_REPLY, message.message_id);
    return { status: "access_denied" };
  }

  const inserted = await inbox.tryInsertProcessing({
    userId: appUser.userId,
    telegramUpdateId: update.update_id,
    chatId,
    messageId: message.message_id,
  });
  if (!inserted) {
    return { status: "duplicate" };
  }

  try {
    if (!text) {
      const sent = await client.sendMessage(
        chatId,
        UNSUPPORTED_MESSAGE_REPLY,
        message.message_id,
      );
      await inbox.markProcessed(update.update_id, {
        botMessageId: sent?.messageId ?? null,
      });
      return { status: "unsupported_message" };
    }

    const unixSeconds = message.date ?? Math.floor(Date.now() / 1000);
    const messageDate = new Date(unixSeconds * 1000).toISOString().slice(0, 10);
    const session = await sessions.getByChatId(chatId);

    const replyToMessageId = message.reply_to_message?.message_id;
    let repliedWorkoutId: string | null = null;
    if (replyToMessageId !== undefined) {
      repliedWorkoutId =
        (await inbox.findWorkoutIdByBotMessage(chatId, replyToMessageId)) ??
        (await inbox.findWorkoutIdByUserMessage(chatId, replyToMessageId));
    }

    const effectiveText = session?.pendingClarificationText
      ? `${session.pendingClarificationText}\nUser follow-up: ${text}`
      : text;
    const effectiveDate = session?.pendingClarificationDate ?? messageDate;
    const targetWorkoutId =
      repliedWorkoutId ??
      session?.pendingTargetWorkoutId ??
      session?.lastWorkoutId ??
      null;
    const targetWorkout = targetWorkoutId
      ? await workouts.getById(appUser.userId, targetWorkoutId)
      : null;

    const extractor =
      deps.extractor ??
      createOpenRouterExtractor({
        apiKey: deps.openRouterApiKey,
        ...(deps.llmModel ? { model: deps.llmModel } : {}),
      });

    const extraction = await extractor.extract({
      messageText: effectiveText,
      messageDate: effectiveDate,
      targetWorkout,
    });

    const action = extraction.action ?? "create";

    if (action === "query" && extraction.query) {
      if (session?.pendingClarificationText) {
        await sessions.clearPendingClarification(chatId);
      }
      const result = await analytics.runQuery(
        appUser.userId,
        extraction.query,
        effectiveDate,
      );
      let answer = formatQueryFallback(result);
      if (extractor.phraseQueryAnswer) {
        try {
          answer = await extractor.phraseQueryAnswer({
            question: text,
            result,
          });
        } catch {
          // Fall back to deterministic formatting if phrasing fails.
        }
      }
      const sent = await client.sendMessage(chatId, answer, message.message_id);
      await inbox.markProcessed(update.update_id, {
        botMessageId: sent?.messageId ?? null,
      });
      return { status: "answered", queryType: extraction.query.type };
    }

    if (extraction.status === "not_a_workout") {
      if (session?.pendingClarificationText) {
        await sessions.clearPendingClarification(chatId);
      }
      const sent = await client.sendMessage(
        chatId,
        NON_WORKOUT_REPLY,
        message.message_id,
      );
      await inbox.markProcessed(update.update_id, {
        botMessageId: sent?.messageId ?? null,
      });
      return { status: "ignored_non_workout" };
    }

    if (
      extraction.status === "needs_clarification" ||
      extraction.confidence < MIN_EXTRACTION_CONFIDENCE
    ) {
      await sessions.setPendingClarification(
        chatId,
        appUser.userId,
        effectiveText,
        effectiveDate,
        targetWorkout?.id ?? null,
      );
      const sent = await client.sendMessage(
        chatId,
        extraction.clarificationQuestion ?? DEFAULT_CLARIFICATION_REPLY,
        message.message_id,
      );
      await inbox.markProcessed(update.update_id, {
        botMessageId: sent?.messageId ?? null,
      });
      return { status: "clarification_needed" };
    }

    if (action === "delete") {
      if (!targetWorkout) {
        if (session?.pendingClarificationText) {
          await sessions.clearPendingClarification(chatId);
        }
        const sent = await client.sendMessage(
          chatId,
          NO_TARGET_WORKOUT_REPLY,
          message.message_id,
        );
        await inbox.markProcessed(update.update_id, {
          botMessageId: sent?.messageId ?? null,
        });
        return { status: "clarification_needed" };
      }

      await workouts.deleteById(appUser.userId, targetWorkout.id);
      if (session?.lastWorkoutId === targetWorkout.id) {
        await sessions.setLastWorkoutId(chatId, appUser.userId, null);
      } else {
        await sessions.clearPendingClarification(chatId);
      }

      const sent = await client.sendMessage(
        chatId,
        `Deleted ${targetWorkout.workoutType} workout (${targetWorkout.workoutDate}).`,
        message.message_id,
      );
      await inbox.markProcessed(update.update_id, {
        botMessageId: sent?.messageId ?? null,
      });
      return { status: "deleted", workoutId: targetWorkout.id };
    }

    if (action === "append") {
      if (!targetWorkout) {
        const sent = await client.sendMessage(
          chatId,
          NO_TARGET_WORKOUT_REPLY,
          message.message_id,
        );
        await inbox.markProcessed(update.update_id, {
          botMessageId: sent?.messageId ?? null,
        });
        return { status: "clarification_needed" };
      }

      if (!extraction.workout || extraction.workout.exercises.length === 0) {
        await sessions.setPendingClarification(
          chatId,
          appUser.userId,
          effectiveText,
          effectiveDate,
          targetWorkout.id,
        );
        const sent = await client.sendMessage(
          chatId,
          extraction.clarificationQuestion ?? DEFAULT_CLARIFICATION_REPLY,
          message.message_id,
        );
        await inbox.markProcessed(update.update_id, {
          botMessageId: sent?.messageId ?? null,
        });
        return { status: "clarification_needed" };
      }

      const updated = await workouts.appendExercises(
        appUser.userId,
        targetWorkout.id,
        extraction.workout.exercises,
      );
      if (!updated) throw new Error("workout disappeared during append");
      await sessions.setLastWorkoutId(chatId, appUser.userId, updated.id);
      await sessions.clearPendingClarification(chatId);

      const sent = await client.sendMessage(
        chatId,
        formatWorkoutReply("Updated", updated),
        message.message_id,
      );
      await inbox.markProcessed(update.update_id, {
        botMessageId: sent?.messageId ?? null,
        workoutId: updated.id,
      });
      return { status: "updated", workoutId: updated.id };
    }

    if (action === "update") {
      if (!targetWorkout) {
        const sent = await client.sendMessage(
          chatId,
          NO_TARGET_WORKOUT_REPLY,
          message.message_id,
        );
        await inbox.markProcessed(update.update_id, {
          botMessageId: sent?.messageId ?? null,
        });
        return { status: "clarification_needed" };
      }

      if (!extraction.workout) {
        await sessions.setPendingClarification(
          chatId,
          appUser.userId,
          effectiveText,
          effectiveDate,
          targetWorkout.id,
        );
        const sent = await client.sendMessage(
          chatId,
          extraction.clarificationQuestion ?? DEFAULT_CLARIFICATION_REPLY,
          message.message_id,
        );
        await inbox.markProcessed(update.update_id, {
          botMessageId: sent?.messageId ?? null,
        });
        return { status: "clarification_needed" };
      }

      const updated = await workouts.replaceById(
        appUser.userId,
        targetWorkout.id,
        {
          workoutDate:
            extraction.workout.workoutDate ?? targetWorkout.workoutDate,
          workoutType:
            extraction.workout.workoutType ?? targetWorkout.workoutType,
          notes: extraction.workout.notes,
          exercises: extraction.workout.exercises,
        },
      );
      if (!updated) throw new Error("workout disappeared during update");
      await sessions.setLastWorkoutId(chatId, appUser.userId, updated.id);
      await sessions.clearPendingClarification(chatId);

      const sent = await client.sendMessage(
        chatId,
        formatWorkoutReply("Updated", updated),
        message.message_id,
      );
      await inbox.markProcessed(update.update_id, {
        botMessageId: sent?.messageId ?? null,
        workoutId: updated.id,
      });
      return { status: "updated", workoutId: updated.id };
    }

    if (!extraction.workout || extraction.workout.exercises.length === 0) {
      await sessions.setPendingClarification(
        chatId,
        appUser.userId,
        effectiveText,
        effectiveDate,
        null,
      );
      const sent = await client.sendMessage(
        chatId,
        extraction.clarificationQuestion ?? DEFAULT_CLARIFICATION_REPLY,
        message.message_id,
      );
      await inbox.markProcessed(update.update_id, {
        botMessageId: sent?.messageId ?? null,
      });
      return { status: "clarification_needed" };
    }

    const saved = await workouts.create(appUser.userId, {
      workoutDate: extraction.workout.workoutDate ?? effectiveDate,
      workoutType: extraction.workout.workoutType ?? "general",
      notes: extraction.workout.notes,
      source: "telegram",
      exercises: extraction.workout.exercises,
    });
    await sessions.setLastWorkoutId(chatId, appUser.userId, saved.id);
    await sessions.clearPendingClarification(chatId);

    const sent = await client.sendMessage(
      chatId,
      formatWorkoutReply("Saved", saved),
      message.message_id,
    );
    await inbox.markProcessed(update.update_id, {
      botMessageId: sent?.messageId ?? null,
      workoutId: saved.id,
    });
    return { status: "saved", workoutId: saved.id };
  } catch (err) {
    await inbox.markFailed(update.update_id).catch(() => {});
    throw err;
  }
}
