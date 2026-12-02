import { eq } from "drizzle-orm";
import type { NeonDatabase } from "./client";
import { telegramSessions } from "./schema";

export type NeonTelegramSession = typeof telegramSessions.$inferSelect;

export function neonSessionsRepository(db: NeonDatabase) {
  return {
    async getByChatId(chatId: number): Promise<NeonTelegramSession | null> {
      const [row] = await db
        .select()
        .from(telegramSessions)
        .where(eq(telegramSessions.chatId, chatId))
        .limit(1);
      return row ?? null;
    },

    async setLastWorkoutId(
      chatId: number,
      userId: string,
      workoutId: string | null,
    ): Promise<void> {
      const now = new Date();
      await db
        .insert(telegramSessions)
        .values({
          chatId,
          userId,
          lastWorkoutId: workoutId,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: telegramSessions.chatId,
          set: {
            userId,
            lastWorkoutId: workoutId,
            updatedAt: now,
          },
        });
    },

    async setPendingClarification(
      chatId: number,
      userId: string,
      text: string,
      date: string,
      targetWorkoutId: string | null,
    ): Promise<void> {
      const now = new Date();
      await db
        .insert(telegramSessions)
        .values({
          chatId,
          userId,
          pendingClarificationText: text,
          pendingClarificationDate: date,
          pendingTargetWorkoutId: targetWorkoutId,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: telegramSessions.chatId,
          set: {
            userId,
            pendingClarificationText: text,
            pendingClarificationDate: date,
            pendingTargetWorkoutId: targetWorkoutId,
            updatedAt: now,
          },
        });
    },

    async clearPendingClarification(chatId: number): Promise<void> {
      await db
        .update(telegramSessions)
        .set({
          pendingClarificationText: null,
          pendingClarificationDate: null,
          pendingTargetWorkoutId: null,
          updatedAt: new Date(),
        })
        .where(eq(telegramSessions.chatId, chatId));
    },
  };
}
