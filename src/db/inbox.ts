import type { InboxMessage, InboxMessageStatus } from "../domain/inbox";

export const INBOX_RETENTION_DAYS = 7;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

interface InboxMessageRow {
  id: string;
  telegram_update_id: number;
  message_id: number;
  chat_id: number | null;
  bot_message_id: number | null;
  workout_id: string | null;
  status: InboxMessageStatus;
  created_at: string;
  expires_at: string;
}

function toInboxMessage(row: InboxMessageRow): InboxMessage {
  return {
    id: row.id,
    telegramUpdateId: row.telegram_update_id,
    messageId: row.message_id,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

export interface TryCreateInboxInput {
  telegramUpdateId: number;
  messageId: number;
  chatId?: number;
  now?: Date;
  retentionDays?: number;
}

export interface MarkProcessedLink {
  botMessageId?: number | null;
  workoutId?: string | null;
}

export type TryCreateInboxResult =
  | { inserted: true; record: InboxMessage }
  | { inserted: false };

export function inboxRepository(db: D1Database) {
  return {
    async tryCreate(input: TryCreateInboxInput): Promise<TryCreateInboxResult> {
      const id = crypto.randomUUID();
      const now = input.now ?? new Date();
      const retentionDays = input.retentionDays ?? INBOX_RETENTION_DAYS;
      const createdAt = now.toISOString();
      const expiresAt = new Date(
        now.getTime() + retentionDays * MS_PER_DAY,
      ).toISOString();

      const result = await db
        .prepare(
          `INSERT INTO inbox_messages
             (id, telegram_update_id, message_id, chat_id, status, created_at, expires_at)
           VALUES (?, ?, ?, ?, 'processing', ?, ?)
           ON CONFLICT (telegram_update_id) DO NOTHING`,
        )
        .bind(
          id,
          input.telegramUpdateId,
          input.messageId,
          input.chatId ?? null,
          createdAt,
          expiresAt,
        )
        .run();

      if (result.meta.changes === 0) {
        return { inserted: false };
      }

      return {
        inserted: true,
        record: {
          id,
          telegramUpdateId: input.telegramUpdateId,
          messageId: input.messageId,
          status: "processing",
          createdAt,
          expiresAt,
        },
      };
    },

    async markProcessed(id: string, link?: MarkProcessedLink): Promise<void> {
      await db
        .prepare(
          `UPDATE inbox_messages
           SET status = 'processed',
               bot_message_id = COALESCE(?, bot_message_id),
               workout_id = COALESCE(?, workout_id)
           WHERE id = ?`,
        )
        .bind(link?.botMessageId ?? null, link?.workoutId ?? null, id)
        .run();
    },

    async markFailed(id: string): Promise<void> {
      await db
        .prepare("UPDATE inbox_messages SET status = 'failed' WHERE id = ?")
        .bind(id)
        .run();
    },

    async findWorkoutIdByMessage(
      chatId: number,
      messageId: number,
    ): Promise<string | null> {
      const row = await db
        .prepare(
          `SELECT workout_id FROM inbox_messages
           WHERE chat_id = ?
             AND (bot_message_id = ? OR message_id = ?)
             AND workout_id IS NOT NULL
           ORDER BY created_at DESC
           LIMIT 1`,
        )
        .bind(chatId, messageId, messageId)
        .first<{ workout_id: string }>();
      return row?.workout_id ?? null;
    },

    async getByUpdateId(telegramUpdateId: number): Promise<InboxMessage | null> {
      const row = await db
        .prepare("SELECT * FROM inbox_messages WHERE telegram_update_id = ?")
        .bind(telegramUpdateId)
        .first<InboxMessageRow>();
      return row ? toInboxMessage(row) : null;
    },

    async deleteExpired(now: Date = new Date()): Promise<number> {
      const result = await db
        .prepare("DELETE FROM inbox_messages WHERE expires_at <= ?")
        .bind(now.toISOString())
        .run();
      return result.meta.changes;
    },
  };
}

export type InboxRepository = ReturnType<typeof inboxRepository>;
