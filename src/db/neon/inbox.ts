import { and, eq, lt } from "drizzle-orm";
import type { NeonDatabase } from "./client";
import { chatMessages, inboxMessages, telegramLinkTokens } from "./schema";

export interface InsertNeonInboxInput {
  userId: string | null;
  telegramUpdateId: number;
  chatId: number;
  messageId: number;
  ttlDays?: number;
  now?: Date;
}

export function neonInboxRepository(db: NeonDatabase) {
  return {
    async tryInsertProcessing(input: InsertNeonInboxInput): Promise<boolean> {
      const now = input.now ?? new Date();
      const expiresAt = new Date(
        now.getTime() + (input.ttlDays ?? 7) * 86_400_000,
      );

      const inserted = await db
        .insert(inboxMessages)
        .values({
          id: crypto.randomUUID(),
          userId: input.userId,
          telegramUpdateId: input.telegramUpdateId,
          chatId: input.chatId,
          messageId: input.messageId,
          status: "processing",
          createdAt: now,
          expiresAt,
        })
        .onConflictDoNothing()
        .returning({ id: inboxMessages.id });

      return inserted.length > 0;
    },

    async markProcessed(
      telegramUpdateId: number,
      meta?: {
        userId?: string | null;
        botMessageId?: number | null;
        workoutId?: string | null;
      },
    ): Promise<void> {
      await db
        .update(inboxMessages)
        .set({
          status: "processed",
          ...(meta?.userId !== undefined ? { userId: meta.userId } : {}),
          ...(meta?.botMessageId !== undefined
            ? { botMessageId: meta.botMessageId }
            : {}),
          ...(meta?.workoutId !== undefined
            ? { workoutId: meta.workoutId }
            : {}),
        })
        .where(eq(inboxMessages.telegramUpdateId, telegramUpdateId));
    },

    async markFailed(telegramUpdateId: number): Promise<void> {
      await db
        .update(inboxMessages)
        .set({ status: "failed" })
        .where(eq(inboxMessages.telegramUpdateId, telegramUpdateId));
    },

    async findWorkoutIdByBotMessage(
      chatId: number,
      botMessageId: number,
    ): Promise<string | null> {
      const [row] = await db
        .select({ workoutId: inboxMessages.workoutId })
        .from(inboxMessages)
        .where(
          and(
            eq(inboxMessages.chatId, chatId),
            eq(inboxMessages.botMessageId, botMessageId),
          ),
        )
        .limit(1);
      return row?.workoutId ?? null;
    },

    async findWorkoutIdByUserMessage(
      chatId: number,
      messageId: number,
    ): Promise<string | null> {
      const [row] = await db
        .select({ workoutId: inboxMessages.workoutId })
        .from(inboxMessages)
        .where(
          and(
            eq(inboxMessages.chatId, chatId),
            eq(inboxMessages.messageId, messageId),
          ),
        )
        .limit(1);
      return row?.workoutId ?? null;
    },

    async deleteExpired(now = new Date()): Promise<{
      inboxDeleted: number;
      linkTokensDeleted: number;
      chatMessagesDeleted: number;
    }> {
      const deletedInbox = await db
        .delete(inboxMessages)
        .where(lt(inboxMessages.expiresAt, now))
        .returning({ id: inboxMessages.id });
      const deletedTokens = await db
        .delete(telegramLinkTokens)
        .where(lt(telegramLinkTokens.expiresAt, now))
        .returning({ token: telegramLinkTokens.token });
      const deletedChats = await db
        .delete(chatMessages)
        .where(lt(chatMessages.expiresAt, now))
        .returning({ id: chatMessages.id });
      return {
        inboxDeleted: deletedInbox.length,
        linkTokensDeleted: deletedTokens.length,
        chatMessagesDeleted: deletedChats.length,
      };
    },
  };
}
