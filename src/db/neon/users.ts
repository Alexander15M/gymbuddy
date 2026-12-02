import { and, eq, gt, isNotNull, isNull } from "drizzle-orm";
import type { NeonDatabase } from "./client";
import { appUsers, telegramLinkTokens } from "./schema";

export type AppUserRecord = typeof appUsers.$inferSelect;

export interface EnsureUserInput {
  userId: string;
  email?: string | null;
  displayName?: string | null;
  autoApprove?: boolean;
}

export function neonUsersRepository(db: NeonDatabase) {
  return {
    async getByUserId(userId: string): Promise<AppUserRecord | null> {
      const [row] = await db
        .select()
        .from(appUsers)
        .where(eq(appUsers.userId, userId))
        .limit(1);
      return row ?? null;
    },

    async getByTelegramUserId(
      telegramUserId: number,
    ): Promise<AppUserRecord | null> {
      const [row] = await db
        .select()
        .from(appUsers)
        .where(eq(appUsers.telegramUserId, telegramUserId))
        .limit(1);
      return row ?? null;
    },

    async listApprovedTelegramUsers(): Promise<AppUserRecord[]> {
      return db
        .select()
        .from(appUsers)
        .where(
          and(
            eq(appUsers.accessStatus, "approved"),
            isNotNull(appUsers.telegramChatId),
          ),
        );
    },

    async ensureUser(input: EnsureUserInput): Promise<AppUserRecord> {
      const existing = await this.getByUserId(input.userId);
      if (existing) {
        if (
          input.autoApprove &&
          existing.accessStatus === "pending"
        ) {
          const [updated] = await db
            .update(appUsers)
            .set({
              accessStatus: "approved",
              updatedAt: new Date(),
            })
            .where(eq(appUsers.userId, input.userId))
            .returning();
          return updated!;
        }
        return existing;
      }

      const [created] = await db
        .insert(appUsers)
        .values({
          userId: input.userId,
          email: input.email ?? null,
          displayName: input.displayName ?? null,
          accessStatus: input.autoApprove ? "approved" : "pending",
        })
        .onConflictDoNothing()
        .returning();

      if (created) return created;
      const refetched = await this.getByUserId(input.userId);
      if (!refetched) {
        throw new Error(`Failed to ensure app_users row for ${input.userId}`);
      }
      return refetched;
    },

    async setAccessStatus(
      userId: string,
      status: "pending" | "approved" | "revoked",
      inviteCodeUsed?: string,
    ): Promise<AppUserRecord | null> {
      const [updated] = await db
        .update(appUsers)
        .set({
          accessStatus: status,
          ...(inviteCodeUsed !== undefined ? { inviteCodeUsed } : {}),
          updatedAt: new Date(),
        })
        .where(eq(appUsers.userId, userId))
        .returning();
      return updated ?? null;
    },

    async createTelegramLinkToken(input: {
      userId: string;
      token: string;
      code: string;
      expiresAt: Date;
    }): Promise<void> {
      await db.insert(telegramLinkTokens).values({
        token: input.token,
        code: input.code,
        userId: input.userId,
        expiresAt: input.expiresAt,
      });
    },

    async consumeTelegramLink(input: {
      tokenOrCode: string;
      telegramUserId: number;
      telegramChatId: number;
      telegramUsername: string | null;
      now?: Date;
    }): Promise<
      | { ok: true; user: AppUserRecord }
      | { ok: false; reason: "invalid_or_expired" | "not_approved" }
    > {
      const now = input.now ?? new Date();
      const trimmed = input.tokenOrCode.trim();
      if (!trimmed) return { ok: false, reason: "invalid_or_expired" };

      const isCode = /^\d{6}$/.test(trimmed);
      const [linkRow] = await db
        .select()
        .from(telegramLinkTokens)
        .where(
          and(
            isCode
              ? eq(telegramLinkTokens.code, trimmed)
              : eq(telegramLinkTokens.token, trimmed),
            isNull(telegramLinkTokens.usedAt),
            gt(telegramLinkTokens.expiresAt, now),
          ),
        )
        .limit(1);

      if (!linkRow) {
        return { ok: false, reason: "invalid_or_expired" };
      }

      const user = await this.getByUserId(linkRow.userId);
      if (!user || user.accessStatus !== "approved") {
        return { ok: false, reason: "not_approved" };
      }

      // Clear any previous user linked to this Telegram ID so re-linking works cleanly.
      await db
        .update(appUsers)
        .set({
          telegramUserId: null,
          telegramChatId: null,
          telegramUsername: null,
          telegramLinkedAt: null,
          updatedAt: now,
        })
        .where(eq(appUsers.telegramUserId, input.telegramUserId));

      await db
        .update(telegramLinkTokens)
        .set({ usedAt: now })
        .where(eq(telegramLinkTokens.token, linkRow.token));

      const [updated] = await db
        .update(appUsers)
        .set({
          telegramUserId: input.telegramUserId,
          telegramChatId: input.telegramChatId,
          telegramUsername: input.telegramUsername,
          telegramLinkedAt: now,
          updatedAt: now,
        })
        .where(eq(appUsers.userId, user.userId))
        .returning();

      return { ok: true, user: updated! };
    },
  };
}
