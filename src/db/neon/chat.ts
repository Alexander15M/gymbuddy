import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import type { NeonDatabase } from "./client";
import { chatMessages } from "./schema";

export interface ChatMessageRecord {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
}

export function neonChatRepository(db: NeonDatabase) {
  return {
    async listRecent(userId: string, limit = 20): Promise<ChatMessageRecord[]> {
      const rows = await db
        .select()
        .from(chatMessages)
        .where(eq(chatMessages.userId, userId))
        .orderBy(desc(chatMessages.createdAt))
        .limit(limit);

      return rows.reverse().map((r) => ({
        id: r.id,
        role: r.role,
        content: r.content,
        createdAt: r.createdAt.toISOString(),
      }));
    },

    async countUserMessagesToday(userId: string, now = new Date()): Promise<number> {
      const utcMidnight = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
      );
      const [row] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(chatMessages)
        .where(
          and(
            eq(chatMessages.userId, userId),
            eq(chatMessages.role, "user"),
            gte(chatMessages.createdAt, utcMidnight),
          ),
        );
      return row?.count ?? 0;
    },

    async appendTurn(
      userId: string,
      userText: string,
      assistantText: string,
      ttlDays = 30,
      now = new Date(),
    ): Promise<void> {
      const expiresAt = new Date(now.getTime() + ttlDays * 86_400_000);
      const userTime = now;
      const assistantTime = new Date(now.getTime() + 1);

      await db.insert(chatMessages).values([
        {
          id: crypto.randomUUID(),
          userId,
          role: "user",
          content: userText,
          createdAt: userTime,
          expiresAt,
        },
        {
          id: crypto.randomUUID(),
          userId,
          role: "assistant",
          content: assistantText,
          createdAt: assistantTime,
          expiresAt,
        },
      ]);
    },
  };
}
