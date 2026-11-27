import type { InboxMessage, InboxMessageStatus } from "../domain/inbox";

export const INBOX_RETENTION_DAYS = 7;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

interface InboxMessageRow {
  id: string;
  telegram_update_id: number;
  message_id: number;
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
  now?: Date;
  retentionDays?: number;
}

export type TryCreateInboxResult =
  | { inserted: true; record: InboxMessage }
  | { inserted: false };

export function inboxRepository(db: D1Database) {
  async function setStatus(id: string, status: InboxMessageStatus): Promise<void> {
    await db
      .prepare("UPDATE inbox_messages SET status = ? WHERE id = ?")
      .bind(status, id)
      .run();
  }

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
             (id, telegram_update_id, message_id, status, created_at, expires_at)
           VALUES (?, ?, ?, 'processing', ?, ?)
           ON CONFLICT (telegram_update_id) DO NOTHING`,
        )
        .bind(id, input.telegramUpdateId, input.messageId, createdAt, expiresAt)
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

    markProcessed(id: string): Promise<void> {
      return setStatus(id, "processed");
    },

    markFailed(id: string): Promise<void> {
      return setStatus(id, "failed");
    },

    async getByUpdateId(telegramUpdateId: number): Promise<InboxMessage | null> {
      const row = await db
        .prepare("SELECT * FROM inbox_messages WHERE telegram_update_id = ?")
        .bind(telegramUpdateId)
        .first<InboxMessageRow>();
      return row ? toInboxMessage(row) : null;
    },
  };
}

export type InboxRepository = ReturnType<typeof inboxRepository>;
