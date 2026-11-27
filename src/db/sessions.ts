export interface TelegramSession {
  chatId: number;
  lastWorkoutId: string | null;
  pendingClarificationText: string | null;
  pendingClarificationDate: string | null;
  pendingTargetWorkoutId: string | null;
  updatedAt: string;
}

interface TelegramSessionRow {
  chat_id: number;
  last_workout_id: string | null;
  pending_clarification_text: string | null;
  pending_clarification_date: string | null;
  pending_target_workout_id: string | null;
  updated_at: string;
}

function toSession(row: TelegramSessionRow): TelegramSession {
  return {
    chatId: row.chat_id,
    lastWorkoutId: row.last_workout_id,
    pendingClarificationText: row.pending_clarification_text,
    pendingClarificationDate: row.pending_clarification_date,
    pendingTargetWorkoutId: row.pending_target_workout_id,
    updatedAt: row.updated_at,
  };
}

export function telegramSessionsRepository(db: D1Database) {
  return {
    async get(chatId: number): Promise<TelegramSession | null> {
      const row = await db
        .prepare("SELECT * FROM telegram_sessions WHERE chat_id = ?")
        .bind(chatId)
        .first<TelegramSessionRow>();
      return row ? toSession(row) : null;
    },

    async setLastWorkout(
      chatId: number,
      workoutId: string | null,
    ): Promise<void> {
      const now = new Date().toISOString();
      await db
        .prepare(
          `INSERT INTO telegram_sessions
             (chat_id, last_workout_id, pending_clarification_text, pending_clarification_date, pending_target_workout_id, updated_at)
           VALUES (?, ?, NULL, NULL, NULL, ?)
           ON CONFLICT (chat_id) DO UPDATE SET
             last_workout_id = excluded.last_workout_id,
             pending_clarification_text = NULL,
             pending_clarification_date = NULL,
             pending_target_workout_id = NULL,
             updated_at = excluded.updated_at`,
        )
        .bind(chatId, workoutId, now)
        .run();
    },

    async setPendingClarification(
      chatId: number,
      input: {
        text: string;
        messageDate: string;
        targetWorkoutId: string | null;
      },
    ): Promise<void> {
      const now = new Date().toISOString();
      await db
        .prepare(
          `INSERT INTO telegram_sessions
             (chat_id, last_workout_id, pending_clarification_text, pending_clarification_date, pending_target_workout_id, updated_at)
           VALUES (?, NULL, ?, ?, ?, ?)
           ON CONFLICT (chat_id) DO UPDATE SET
             pending_clarification_text = excluded.pending_clarification_text,
             pending_clarification_date = excluded.pending_clarification_date,
             pending_target_workout_id = excluded.pending_target_workout_id,
             updated_at = excluded.updated_at`,
        )
        .bind(chatId, input.text, input.messageDate, input.targetWorkoutId, now)
        .run();
    },

    async clearPendingClarification(chatId: number): Promise<void> {
      const now = new Date().toISOString();
      await db
        .prepare(
          `UPDATE telegram_sessions
           SET pending_clarification_text = NULL,
               pending_clarification_date = NULL,
               pending_target_workout_id = NULL,
               updated_at = ?
           WHERE chat_id = ?`,
        )
        .bind(now, chatId)
        .run();
    },
  };
}
