import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { INBOX_RETENTION_DAYS, inboxRepository } from "../src/db/inbox";

const inbox = inboxRepository(env.DB);

describe("inboxRepository", () => {
  it("inserts a processing record with a 7-day retention window", async () => {
    const now = new Date("2026-11-27T12:00:00.000Z");
    const result = await inbox.tryCreate({
      telegramUpdateId: 42,
      messageId: 7,
      now,
    });

    expect(result.inserted).toBe(true);
    if (!result.inserted) return;

    expect(result.record.status).toBe("processing");
    expect(result.record.createdAt).toBe("2026-11-27T12:00:00.000Z");
    const expectedExpiry = new Date(
      now.getTime() + INBOX_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    ).toISOString();
    expect(result.record.expiresAt).toBe(expectedExpiry);
    expect(INBOX_RETENTION_DAYS).toBe(7);

    const stored = await inbox.getByUpdateId(42);
    expect(stored).toEqual(result.record);
  });

  it("ignores duplicate telegram_update_id without overwriting", async () => {
    const first = await inbox.tryCreate({ telegramUpdateId: 100, messageId: 1 });
    expect(first.inserted).toBe(true);
    if (first.inserted) {
      await inbox.markProcessed(first.record.id);
    }

    const second = await inbox.tryCreate({ telegramUpdateId: 100, messageId: 2 });
    expect(second).toEqual({ inserted: false });

    const stored = await inbox.getByUpdateId(100);
    expect(stored?.status).toBe("processed");
    expect(stored?.messageId).toBe(1);
  });

  it("transitions status to processed or failed", async () => {
    const created = await inbox.tryCreate({ telegramUpdateId: 200, messageId: 5 });
    expect(created.inserted).toBe(true);
    if (!created.inserted) return;

    await inbox.markFailed(created.record.id);
    expect((await inbox.getByUpdateId(200))?.status).toBe("failed");

    await inbox.markProcessed(created.record.id);
    expect((await inbox.getByUpdateId(200))?.status).toBe("processed");
  });

  it("deletes only expired rows via deleteExpired", async () => {
    const oldTime = new Date("2026-11-01T00:00:00.000Z");
    const recentTime = new Date("2026-11-26T00:00:00.000Z");

    await inbox.tryCreate({ telegramUpdateId: 301, messageId: 1, now: oldTime });
    await inbox.tryCreate({ telegramUpdateId: 302, messageId: 2, now: recentTime });

    const deleted = await inbox.deleteExpired(new Date("2026-11-27T00:00:00.000Z"));
    expect(deleted).toBe(1);
    expect(await inbox.getByUpdateId(301)).toBeNull();
    expect(await inbox.getByUpdateId(302)).not.toBeNull();
  });
});
