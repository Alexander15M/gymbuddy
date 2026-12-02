import { NextResponse } from "next/server";
import { createNeonDb } from "../../../../db/neon/client";
import { telegramUpdateSchema } from "../../../../http/schemas";
import { constantTimeEqual } from "../../../../lib/auth/access";
import { processTelegramUpdate } from "../../../../lib/telegram/processor";

export async function POST(request: Request) {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const openRouterApiKey = process.env.OPENROUTER_API_KEY?.trim();

  if (!expectedSecret || !botToken || !openRouterApiKey || !process.env.DATABASE_URL) {
    return NextResponse.json(
      { error: "telegram_webhook_misconfigured" },
      { status: 500 },
    );
  }

  const providedSecret = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!constantTimeEqual(providedSecret, expectedSecret)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = telegramUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_update" }, { status: 400 });
  }

  const db = createNeonDb();
  const result = await processTelegramUpdate(parsed.data, {
    db,
    botToken,
    openRouterApiKey,
    ...(process.env.LLM_MODEL ? { llmModel: process.env.LLM_MODEL } : {}),
  });

  return NextResponse.json(result);
}
