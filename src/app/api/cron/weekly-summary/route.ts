import { NextResponse } from "next/server";
import { neonAnalyticsRepository } from "../../../../db/neon/analytics";
import { createNeonDb } from "../../../../db/neon/client";
import { neonUsersRepository } from "../../../../db/neon/users";
import { constantTimeEqual } from "../../../../lib/auth/access";
import { createOpenRouterExtractor } from "../../../../llm/openrouter";
import { createTelegramClient } from "../../../../telegram/client";
import {
  formatWeeklySummaryFallback,
  localIsoDate,
} from "../../../../telegram/weeklySummaryFormat";

function isCronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const auth = request.headers.get("authorization") ?? "";
  return constantTimeEqual(auth, `Bearer ${secret}`);
}

export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  if (process.env.WEEKLY_SUMMARY_ENABLED?.trim().toLowerCase() === "false") {
    return NextResponse.json({ ok: true, sent: 0, skipped: "disabled" });
  }

  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken || !process.env.DATABASE_URL) {
    return NextResponse.json(
      { error: "weekly_summary_misconfigured" },
      { status: 500 },
    );
  }

  const db = createNeonDb();
  const users = await neonUsersRepository(db).listApprovedTelegramUsers();
  const analytics = neonAnalyticsRepository(db);
  const client = createTelegramClient(botToken);
  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  const extractor = openRouterKey
    ? createOpenRouterExtractor({
        apiKey: openRouterKey,
        ...(process.env.LLM_MODEL ? { model: process.env.LLM_MODEL } : {}),
      })
    : null;

  const now = new Date();
  let sentCount = 0;

  for (const user of users) {
    if (user.telegramChatId === null) continue;
    const offsetHours = user.timezoneOffsetMinutes / 60;
    const referenceDate = localIsoDate(now, offsetHours);
    const report = await analytics.weeklyReport(user.userId, referenceDate);

    let text = formatWeeklySummaryFallback(report);
    if (extractor?.phraseWeeklySummary) {
      try {
        text = await extractor.phraseWeeklySummary(report);
      } catch {
        // Keep deterministic Spanish fallback.
      }
    }

    await client.sendMessage(user.telegramChatId, text);
    sentCount++;
  }

  return NextResponse.json({ ok: true, sent: sentCount });
}
